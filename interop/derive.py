"""Compare public keys only. Native PDA derivation runs in the solders Rust extension."""

import base64
import hashlib
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent / ".rust"))
try:
    import solders
    from solders.pubkey import Pubkey
except ImportError as exc:
    raise SystemExit("Install the pinned native bindings as described in interop/README.md.") from exc


def derive(data):
    public_key = base64.b64decode(data, validate=True)
    if len(public_key) != 1312:
        raise ValueError("Expected a 1,312-byte ML-DSA-44 public key")
    digest = hashlib.sha256(public_key).digest()
    seeds = [b"typed-signer", b"\x01", digest]
    system = Pubkey.from_string("11111111111111111111111111111111")
    address, bump = Pubkey.find_program_address(seeds, system)
    if address.is_on_curve() or address != Pubkey.create_program_address(seeds + [bytes([bump])], system):
        raise ValueError("Native SDK address consistency check failed")
    return {"publicKeySha256": digest.hex(), "address": str(address), "bump": bump}


if __name__ == "__main__":
    print(json.dumps({"solders": solders.__version__, "cases": [derive(key) for key in json.load(sys.stdin)]}))
