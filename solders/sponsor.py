"""Disposable Edgenet sponsor. Only the public address and one signature leave this process."""

import base64
import json
from pathlib import Path
import struct
import sys

sys.path.insert(0, str(Path(sys.argv[1]).resolve()))
import solders
from solders.hash import Hash
from solders.keypair import Keypair
from solders.pubkey import Pubkey
from solders.system_program import TransferParams, transfer


def expected_message(payer, sender, recipient, lamports, blockhash):
    """Encode only the pinned Kit v2 single-transfer layout, independently of Kit."""
    ix = transfer(TransferParams(from_pubkey=sender, to_pubkey=recipient, lamports=lamports))
    if len(ix.data) != 12 or ix.program_id != Pubkey.default():
        raise ValueError("Unsupported System transfer")
    return b"".join((
        # Version, two writable signers, one readonly program, two config fields.
        struct.pack("<BBBBI", 0x82, 2, 0, 1, 0x0C),
        bytes(blockhash),
        bytes((1, 4)),  # One instruction, four static accounts.
        bytes(payer), bytes(sender), bytes(recipient), bytes(ix.program_id),
        struct.pack("<II", 10_000, 65_536),  # CU and loaded account data limits.
        struct.pack("<BBH", 3, 2, len(ix.data)),  # Program index, accounts, data length.
        bytes((1, 2)),  # Sender, recipient.
        bytes(ix.data),
    ))


def run():
    if solders.__version__ != "0.29.0":
        raise RuntimeError("Unexpected solders version")
    sender, recipient = map(Pubkey.from_string, sys.argv[2:4])
    lamports = int(sys.argv[4])
    payer = Keypair()
    pubkey = payer.pubkey()
    if len({pubkey, sender, recipient, Pubkey.default()}) != 4 or not 0 < lamports < 2**64:
        raise ValueError("Invalid transfer policy")
    print(pubkey, flush=True)

    line = sys.stdin.buffer.readline(512)
    if not line or not line.endswith(b"\n"):
        return
    request = json.loads(line)
    blockhash = Hash.from_string(request["blockhash"])
    message = base64.b64decode(request["message"], validate=True)
    if blockhash == Hash.default() or message != expected_message(
        pubkey, sender, recipient, lamports, blockhash
    ):
        raise ValueError("Transaction outside sponsor policy")
    signature = payer.sign_message(message)
    if not signature.verify(pubkey, message):
        raise RuntimeError("Invalid sponsor signature")
    print(base64.b64encode(bytes(signature)).decode("ascii"), flush=True)


if __name__ == "__main__":
    try:
        run()
    except Exception:
        # Protocol errors never return input data or exception details to the caller.
        print("REJECTED", flush=True)
        sys.exit(1)
