import { LoyalPrivateTransactionsClient, ER_VALIDATOR, MAGIC_PROGRAM_ID, MAGIC_CONTEXT_ID } from "@loyal-labs/private-transactions";
import { Keypair, PublicKey, Connection } from "@solana/web3.js";
import { BN } from "bn.js";

import { config } from "dotenv";
import { getOrCreateAssociatedTokenAccount } from "@solana/spl-token";

config({
    path: ".env"
})

export const connection = new Connection("https://api.devnet.solana.com");
export const tokenMint = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
export const signer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.KEYPAIR_BYTES)));
export const signer_publicKey = signer.publicKey

// ✅ No top-level await — wrap everything async
let client;
let signerTokenAccount;

export async function initHelpers() {
    client = await LoyalPrivateTransactionsClient.fromConfig({
        signer,
        baseRpcEndpoint: "https://api.devnet.solana.com",
        ephemeralRpcEndpoint: "https://tee.magicblock.app",
        ephemeralWsEndpoint: "wss://tee.magicblock.app",
    });

    signerTokenAccount = (await getOrCreateAssociatedTokenAccount(
        connection,
        signer,
        tokenMint,
        signer.publicKey
    )).address;

    console.log("Token Mint Address:", tokenMint.toBase58());
    console.log("Token Account Balance:", signerTokenAccount.amount);

    return { client, signerTokenAccount };
}


export async function payToUsername({username,tokenMint,amount,user,payer,user_token_account}) {

  const bnAmount = new BN(amount)

  await client.initializeDeposit({ user: signer.publicKey, tokenMint, payer: signer.publicKey });
  console.log("Initialize Deposit Succesful.. ");
  
  await client.modifyBalance({ user: signer.publicKey, tokenMint, payer: signer.publicKey, userTokenAccount: user_token_account , amount: bnAmount, increase: true });
  console.log("Modify Balance Succesful..");
  
  
  await client.createPermission({ user: signer.publicKey, tokenMint, payer: signer.publicKey });
  console.log("Create Permission Succesful..");

  await client.delegateDeposit({ user: signer.publicKey, tokenMint, payer: signer.publicKey, validator: ER_VALIDATOR });
  console.log("Delegate Deposit Succesful..");

    await client.transferToUsernameDeposit({
        username: username,
        tokenMint: tokenMint,
        amount: bnAmount,
        user: user,
        payer: payer,
        sessionToken: null
    });
    console.log(`Transferring ${bnAmount} to username: ${username} succesful..`)


  await client.undelegateDeposit({ user: signer.publicKey, tokenMint, payer: signer.publicKey, sessionToken: null, magicProgram: MAGIC_PROGRAM_ID, magicContext: MAGIC_CONTEXT_ID });
  console.log("Undelegate Deposit succesful..");
  
  await client.modifyBalance({ user: signer.publicKey, tokenMint, payer: signer.publicKey, userTokenAccount: user_token_account, amount: bnAmount, increase: false });
  console.log("Modify Balance Succesfull...");
  
}