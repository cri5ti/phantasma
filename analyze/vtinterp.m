// vtinterp — frame interpolation with Apple's VideoToolbox frame processor (VTFrameRateConversion, macOS 15.4+:
// a learned model that runs on the GPU / Neural Engine). analyze/flow.py --engine apple builds and runs it; there is
// nothing to install: it compiles with the Xcode command line tools (xcrun clang) into ~/.cache/mvgen.
//
//   vtinterp W H N normal|quality
//     stdin   rgb24 frames, W×H, in order
//     stdout  rgb24 frames: each source frame, then its N−1 in-betweens towards the next (phases 1/N … (N−1)/N);
//             the last source frame is held N times, so the copy keeps the clip's duration (as analyze/flow.py does)
//     stderr  errors, and a timing line at the end
//
// Build:  xcrun clang -fobjc-arc -O2 analyze/vtinterp.m -framework Foundation -framework VideoToolbox \
//           -framework CoreVideo -framework CoreMedia -o vtinterp
#import <Foundation/Foundation.h>
#import <VideoToolbox/VideoToolbox.h>
#include <stdio.h>

static int W, H;

static CVPixelBufferRef newBuf(NSDictionary *attrs, OSType fmt) {
  CVPixelBufferRef b = NULL;
  NSMutableDictionary *a = [attrs mutableCopy];
  a[(id)kCVPixelBufferIOSurfacePropertiesKey] = @{};
  if (CVPixelBufferCreate(NULL, W, H, fmt, (__bridge CFDictionaryRef)a, &b) != kCVReturnSuccess) { fprintf(stderr, "vtinterp: could not allocate a %dx%d frame\n", W, H); exit(2); }
  return b;
}

/** the next rgb24 frame from stdin into a half-float RGBA buffer; 0 at the end of the input */
static int readFrame(uint8_t *rgb, CVPixelBufferRef dst) {
  size_t n = (size_t)W * H * 3, got = 0;
  while (got < n) { size_t r = fread(rgb + got, 1, n - got, stdin); if (r == 0) return 0; got += r; }
  CVPixelBufferLockBaseAddress(dst, 0);
  uint8_t *base = CVPixelBufferGetBaseAddress(dst); size_t stride = CVPixelBufferGetBytesPerRow(dst);
  for (int y = 0; y < H; y++) {
    _Float16 *p = (_Float16 *)(base + y * stride); const uint8_t *s = rgb + (size_t)y * W * 3;
    for (int x = 0; x < W; x++) { p[4*x] = s[3*x] / 255.0f; p[4*x+1] = s[3*x+1] / 255.0f; p[4*x+2] = s[3*x+2] / 255.0f; p[4*x+3] = 1; }
  }
  CVPixelBufferUnlockBaseAddress(dst, 0);
  return 1;
}

static void writeFrame(CVPixelBufferRef src, uint8_t *rgb) {
  CVPixelBufferLockBaseAddress(src, kCVPixelBufferLock_ReadOnly);
  uint8_t *base = CVPixelBufferGetBaseAddress(src); size_t stride = CVPixelBufferGetBytesPerRow(src);
  for (int y = 0; y < H; y++) {
    const _Float16 *p = (const _Float16 *)(base + y * stride); uint8_t *d = rgb + (size_t)y * W * 3;
    for (int x = 0; x < W; x++) for (int c = 0; c < 3; c++) { float v = p[4*x+c] * 255.0f + 0.5f; d[3*x+c] = v < 0 ? 0 : v > 255 ? 255 : (uint8_t)v; }
  }
  CVPixelBufferUnlockBaseAddress(src, kCVPixelBufferLock_ReadOnly);
  if (fwrite(rgb, 1, (size_t)W * H * 3, stdout) != (size_t)W * H * 3) exit(0);  // reader gone (job cancelled)
}

static OSType formatOf(NSDictionary *attrs) {
  id v = attrs[(id)kCVPixelBufferPixelFormatTypeKey];
  return [v isKindOfClass:NSArray.class] ? [((NSArray *)v)[0] unsignedIntValue] : [v unsignedIntValue];
}

int main(int argc, char **argv) { @autoreleasepool {
  if (argc < 5) { fprintf(stderr, "usage: vtinterp W H N normal|quality\n"); return 1; }
  W = atoi(argv[1]); H = atoi(argv[2]);
  int N = atoi(argv[3]);
  BOOL q = strcmp(argv[4], "quality") == 0;
  if (W < 16 || H < 16 || N < 2 || N > 16) { fprintf(stderr, "vtinterp: bad size or factor\n"); return 1; }
  if (!VTFrameRateConversionConfiguration.supported) { fprintf(stderr, "vtinterp: this Mac has no VideoToolbox frame-rate conversion (needs macOS 15.4+ on Apple silicon)\n"); return 2; }
  VTFrameRateConversionConfiguration *cfg = [[VTFrameRateConversionConfiguration alloc] initWithFrameWidth:W frameHeight:H usePrecomputedFlow:NO
      qualityPrioritization:q ? VTFrameRateConversionConfigurationQualityPrioritizationQuality : VTFrameRateConversionConfigurationQualityPrioritizationNormal
      revision:VTFrameRateConversionConfiguration.defaultRevision];
  if (!cfg) { fprintf(stderr, "vtinterp: frame-rate conversion does not support %dx%d\n", W, H); return 2; }
  VTFrameProcessor *proc = [[VTFrameProcessor alloc] init];
  NSError *err = nil;
  if (![proc startSessionWithConfiguration:cfg error:&err]) { fprintf(stderr, "vtinterp: %s\n", err.localizedDescription.UTF8String); return 2; }
  NSDictionary *srcA = cfg.sourcePixelBufferAttributes, *dstA = cfg.destinationPixelBufferAttributes;
  OSType srcFmt = formatOf(srcA), dstFmt = formatOf(dstA);
  uint8_t *rgb = malloc((size_t)W * H * 3);
  CVPixelBufferRef a = newBuf(srcA, srcFmt), b = newBuf(srcA, srcFmt);
  // the in-between buffers are written out before the next pair, so one set serves every pair
  NSMutableArray *outBufs = [NSMutableArray array], *phases = [NSMutableArray array];
  for (int k = 1; k < N; k++) { [phases addObject:@((float)k / N)]; [outBufs addObject:(__bridge_transfer id)newBuf(dstA, dstFmt)]; }
  if (!readFrame(rgb, a)) return 0;
  int64_t i = 0; double tproc = 0;
  for (;;) {
    int more = readFrame(rgb, b);
    writeFrame(a, rgb);
    if (!more) { for (int k = 1; k < N; k++) writeFrame(a, rgb); break; }
    NSMutableArray *dst = [NSMutableArray array];
    for (int k = 1; k < N; k++)
      [dst addObject:[[VTFrameProcessorFrame alloc] initWithBuffer:(__bridge CVPixelBufferRef)outBufs[k - 1] presentationTimeStamp:CMTimeMake(i * N + k, 1000)]];
    VTFrameProcessorFrame *fa = [[VTFrameProcessorFrame alloc] initWithBuffer:a presentationTimeStamp:CMTimeMake(i * N, 1000)];
    VTFrameProcessorFrame *fb = [[VTFrameProcessorFrame alloc] initWithBuffer:b presentationTimeStamp:CMTimeMake((i + 1) * N, 1000)];
    VTFrameRateConversionParameters *p = [[VTFrameRateConversionParameters alloc] initWithSourceFrame:fa nextFrame:fb opticalFlow:nil
        interpolationPhase:phases submissionMode:VTFrameRateConversionParametersSubmissionModeSequential destinationFrames:dst];
    NSDate *t0 = [NSDate date];
    if (![proc processWithParameters:p error:&err]) { fprintf(stderr, "vtinterp: frame %lld: %s\n", i, err.localizedDescription.UTF8String); return 3; }
    tproc += -[t0 timeIntervalSinceNow];
    for (VTFrameProcessorFrame *d in dst) writeFrame(d.buffer, rgb);
    fflush(stdout);
    CVPixelBufferRef t = a; a = b; b = t;
    i++;
  }
  fflush(stdout);
  fprintf(stderr, "vtinterp: %lld pairs, %.1f ms per pair in the frame processor\n", i, i ? tproc * 1000 / i : 0);
  [proc endSession];
  CVPixelBufferRelease(a); CVPixelBufferRelease(b); free(rgb);
  return 0;
}}
