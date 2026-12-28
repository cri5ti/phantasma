"""phantasma's settings for the Python scripts (definitions: src/core/settings).

Started by the server, a script gets every setting as JSON in MV_SETTINGS, the compute device in MV_DEVICE, the
precision in MV_PRECISION and phantasma's model folder in MVGEN_CACHE (server/settings.ts childEnv). Run by hand,
the defaults hold (or those variables, set by hand).
"""
import json
import os

try:
    _ALL = json.loads(os.environ.get("MV_SETTINGS") or "{}")
except Exception:
    _ALL = {}


def setting(key, default):
    """a setting's value, or `default` when it is not given or is not of the default's type"""
    v = _ALL.get(key)
    if v is None:
        return default
    if isinstance(default, bool):
        return v if isinstance(v, bool) else default
    if isinstance(default, (int, float)):
        return v if isinstance(v, (int, float)) and not isinstance(v, bool) else default
    return v if isinstance(v, type(default)) else default


def cache_dir():
    """where phantasma keeps its own downloaded models (face landmarker, LaMa, UFM, the vtinterp helper)"""
    d = os.environ.get("MVGEN_CACHE") or os.path.join(os.path.expanduser("~"), ".cache", "mvgen")
    os.makedirs(d, exist_ok=True)
    return d


def device(torch):
    """the torch device: Settings → Machine → Compute on (MV_DEVICE), when this machine has it; else Apple GPU, NVIDIA, CPU"""
    want = (os.environ.get("MV_DEVICE") or "auto").lower()
    mps = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
    cuda = torch.cuda.is_available()
    if want == "cpu":
        return "cpu"
    if want == "mps" and mps:
        return "mps"
    if want == "cuda" and cuda:
        return "cuda"
    return "mps" if mps else "cuda" if cuda else "cpu"


def half_ok(dev):
    """use half precision on this device? (Settings → Machine → Precision: MV_PRECISION=fp32 says no)"""
    return dev != "cpu" and (os.environ.get("MV_PRECISION") or "auto").lower() != "fp32"
