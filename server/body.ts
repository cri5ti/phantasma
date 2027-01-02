// What a page or an agent sends with a request.

/** as text. Joined before it is decoded: a piece can end in the middle of a character (·, è, 잠), which would be lost */
export const readBody = (req: any) =>
  new Promise<string>((res, rej) => {
    const b: Buffer[] = [];
    req.on('data', (c: Buffer) => b.push(c));
    req.on('end', () => res(Buffer.concat(b).toString('utf8')));
    req.on('error', rej);
  });
