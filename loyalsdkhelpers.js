import {
    LoyalPrivateTransactionsClient,
    ER_VALIDATOR,
    MAGIC_PROGRAM_ID,
    MAGIC_CONTEXT_ID,
    findUsernameDepositPda,
} from "@loyal-labs/private-transactions";
import { Keypair, PublicKey, Connection } from "@solana/web3.js";
import { BN } from "bn.js";
import { config } from "dotenv";
import { getOrCreateAssociatedTokenAccount } from "@solana/spl-token";

config({ path: ".env" });

export const connection = new Connection("https://api.devnet.solana.com");
export const tokenMint = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
export const signer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.KEYPAIR_BYTES)));
export const signer_publicKey = signer.publicKey;

export let client;
export let signerTokenAccount;

export async function initHelpers() {
    client = await LoyalPrivateTransactionsClient.fromConfig({
        signer,
        baseRpcEndpoint: "https://api.devnet.solana.com",
        ephemeralRpcEndpoint: "https://tee.magicblock.app",
        ephemeralWsEndpoint: "wss://tee.magicblock.app",
    });

    signerTokenAccount = (
        await getOrCreateAssociatedTokenAccount(connection, signer, tokenMint, signer.publicKey)
    ).address;

    console.log("Helpers initialized. Token account:", signerTokenAccount.toBase58());
    return { client, signerTokenAccount };
}

// Check if the SENDER's user deposit PDA is currently delegated to the TEE.
// Uses the SDK query so we get the correct PDA address without any manual derivation.
async function ensureUndelegated() {
    const deposit = await client.getBaseDeposit(signer.publicKey, tokenMint);
    if (!deposit) return; // deposit doesn't exist yet, nothing to undelegate

    const info = await connection.getAccountInfo(deposit.address, "confirmed");
    if (info?.owner.toBase58() === "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh") {
        console.log("Sender deposit is delegated — undelegating first...");
        await client.undelegateDeposit({
            user: signer.publicKey,
            tokenMint,
            payer: signer.publicKey,
            sessionToken: null,
            magicProgram: MAGIC_PROGRAM_ID,
            magicContext: MAGIC_CONTEXT_ID,
        });
        console.log("Pre-undelegate complete.");
    }
}

// Ensure the bot's own sender deposit exists on startup. Idempotent.
export async function ensureSignerDeposit() {
    try {
        await client.initializeDeposit({
            user: signer.publicKey,
            tokenMint,
            payer: signer.publicKey,
        });
        console.log("Signer deposit initialized.");
    } catch (e) {
        console.log("Signer deposit already exists.");
    }
}

// Ensure a username deposit exists for a recipient AND that it is delegated to PER.
// The delegation check uses getBaseUsernameDeposit + account owner, not isDelegated
// (which checks a user/wallet PDA — wrong PDA type for username deposits).
// This is called once at /start registration and is safe to call again (idempotent).
export async function ensureUsernameDeposit(username) {
    // Step 1: initialize the username deposit on base layer (idempotent)
    try {
        await client.initializeUsernameDeposit({
            username,
            tokenMint,
            payer: signer.publicKey,
        });
        console.log(`Username deposit initialized for @${username}`);
    } catch (error) {
        console.error(error)
        // console.log(`Username deposit already exists for @${username}`);
    }

    // Step 2: check if the username deposit is already delegated.
    // We must do this OUTSIDE the try/catch above so it runs whether or not
    // the deposit was just created or already existed.
    const deposit = await client.getBaseUsernameDeposit(username, tokenMint);
    if (!deposit) {
        console.log(deposit)
        console.error(`Username deposit still not found after init for @${username}`);
        return;
    }

    const info = await connection.getAccountInfo(deposit.address, "confirmed");
    const alreadyDelegated =
        info?.owner.toBase58() === "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh";

    if (!alreadyDelegated) {
        console.log(`Delegating username deposit for @${username}...`);
        await client.delegateUsernameDeposit({
            username,           // keyed by username string, NOT by wallet pubkey
            tokenMint,
            payer: signer.publicKey,
            validator: ER_VALIDATOR,
        });
        console.log(`Username deposit delegated for @${username}`);
    } else {
        console.log(`Username deposit already delegated for @${username}`);
    }
}




// Full payment flow: shield → permission → delegate → transfer (PER) → undelegate
export async function payToUsername({ username, amount, user, payer, user_token_account }) {
    // USDC has 6 decimals — convert human-readable amount to raw lamports
    const rawAmount = new BN(Math.round(amount * 1_000_000));

    // Sender must NOT be delegated before modifyBalance
    await ensureUndelegated();

    // Receiver's username deposit must be initialized and delegated before transfer
    await ensureUsernameDeposit(username);

    // Shield: move real tokens from user ATA → vault, increment deposit balance
    await client.modifyBalance({
        user: signer.publicKey,
        tokenMint,
        payer: signer.publicKey,
        userTokenAccount: user_token_account,
        amount: rawAmount,
        increase: true,
    });
    console.log("modifyBalance (shield) done");

    // Create permission PDA — gates PER access. Idempotent.
    try {
        await client.createPermission({ user: signer.publicKey, tokenMint, payer: signer.publicKey });
        console.log("createPermission done");
    } catch (e) {
        console.log("Permission already exists, skipping.");
    }

    // Delegate sender deposit to TEE validator
    await client.delegateDeposit({
        user: signer.publicKey,
        tokenMint,
        payer: signer.publicKey,
        validator: ER_VALIDATOR,
    });
    console.log("delegateDeposit (sender) done");

    // Private transfer on PER layer — both PDAs must be DELeGG-owned at this point
    await client.transferToUsernameDeposit({
        username,
        tokenMint,
        amount: rawAmount,
        user,
        payer,
        sessionToken: null,
    });
    console.log(`transferToUsernameDeposit → @${username} done`);

    // Undelegate: commit PER state back to base layer, restore program ownership
    await client.undelegateDeposit({
        user: signer.publicKey,
        tokenMint,
        payer: signer.publicKey,
        sessionToken: null,
        magicProgram: MAGIC_PROGRAM_ID,
        magicContext: MAGIC_CONTEXT_ID,
    });
    console.log("undelegateDeposit done — payment complete");
}