//! Single-use adapter for one pinned, sponsored System transfer fixture.
//! The parent validates the sponsor, recipient, blockhash and transfer intent.
use serde::Deserialize;
use solana_ml_dsa_keypair::MlDsa44Keypair;
use std::io::{self, BufRead, Read, Write};
use std::process::ExitCode;

const MAX_LINE: u64 = 1024;
const MESSAGE_LEN: usize = 196;
const MAX_LAMPORTS: u64 = 5_000_000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    message: String,
    context: String,
}

fn parse(mut source: impl BufRead, address: &[u8]) -> Result<[u8; MESSAGE_LEN], ()> {
    let mut line = Vec::new();
    source.by_ref().take(MAX_LINE + 1).read_until(b'\n', &mut line).map_err(|_| ())?;
    if line.len() as u64 > MAX_LINE || !line.ends_with(b"\n") {
        return Err(());
    }
    let request: Request = serde_json::from_slice(&line).map_err(|_| ())?;
    let mut context = [0u8; 32];
    let mut message = [0u8; MESSAGE_LEN];
    hex::decode_to_slice(&request.context, &mut context).map_err(|_| ())?;
    hex::decode_to_slice(&request.message, &mut message).map_err(|_| ())?;
    let payer = &message[42..74];
    let sender = &message[74..106];
    let recipient = &message[106..138];
    let amount = u64::from_le_bytes(message[188..196].try_into().map_err(|_| ())?);
    // v2 with 2 signers, a blockhash, one instruction and 4 static keys.
    // The header and config are specific to the toolkit's 196-byte message.
    if context.as_slice() != address
        || sender != address
        || message[0..8] != [0x82, 2, 0, 1, 12, 0, 0, 0]
        || message[40..42] != [1, 4]
        || payer == sender || recipient == sender || payer == recipient
        || payer == [0; 32] || recipient == [0; 32]
        || message[138..170] != [0; 32] // System Program
        || message[170..178] != [16, 39, 0, 0, 0, 0, 1, 0] // 10,000 CU, 65,536 data bytes
        || message[178..188] != [3, 2, 12, 0, 1, 2, 2, 0, 0, 0] // System transfer, keys 1 -> 2
        || !(1..=MAX_LAMPORTS).contains(&amount)
    {
        return Err(());
    }
    Ok(message)
}

fn run() -> Result<(), ()> {
    let wallet = MlDsa44Keypair::new();
    let address = wallet.address();
    let mut out = io::stdout().lock();
    writeln!(out, "{}", serde_json::json!({
        "publicKey": hex::encode(wallet.public_key()),
        "addressHex": hex::encode(address.as_ref()),
        "bump": wallet.bump(),
    })).map_err(|_| ())?;
    out.flush().map_err(|_| ())?;
    let message = parse(io::stdin().lock(), address.as_ref())?;
    // Blueshift uses its independently derived address as the signing context.
    let signature = wallet.try_sign(&message).map_err(|_| ())?;
    writeln!(out, "{}", serde_json::json!({"signature": hex::encode(signature)})).map_err(|_| ())?;
    out.flush().map_err(|_| ())
}

fn main() -> ExitCode {
    std::panic::set_hook(Box::new(|_| eprintln!("Signer unavailable")));
    if run().is_ok() {
        ExitCode::SUCCESS
    } else {
        eprintln!("Transfer rejected");
        ExitCode::FAILURE
    }
}
