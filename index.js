import { Telegraf } from "telegraf";
import { PublicKey } from "@solana/web3.js";
import { MAGIC_PROGRAM_ID, MAGIC_CONTEXT_ID } from "@loyal-labs/private-transactions";
import {
    payToUsername,
    initHelpers,
    ensureSignerDeposit,
    ensureUsernameDeposit,
    connection,
    signer,
    signer_publicKey,
    client,
} from "./loyalsdkhelpers.js";

const tokenMint = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");

const { client: sdkClient, signerTokenAccount } = await initHelpers();

await ensureSignerDeposit();

console.log("Signer pubkey:", signer_publicKey.toBase58());
const balance = await connection.getTokenAccountBalance(signerTokenAccount, "confirmed");
console.log("Token Account Balance:", balance.value.uiAmount, "USDC");

const bot = new Telegraf(process.env.BOT_TOKEN);

// In-memory store: { [username]: { id: number, wallet: string } }
const users = {};
// In-memory store: { [requestId]: { from, to, amount, memo, status } }
const paymentRequests = {};

// /start <WalletAddress>
// Registers the user and ensures their username deposit exists and is delegated.
bot.start(async (ctx) => {
    const args = ctx.message.text.split(" ");
    const walletKey = args[1];

    if (!walletKey) {
        return ctx.reply("Please provide your Solana wallet address:\n/start <YourWalletAddress>");
    }

    // Validate it's a real public key before storing
    try {
        new PublicKey(walletKey);
    } catch {
        return ctx.reply("Invalid wallet address. Please provide a valid Solana public key.");
    }

    const userId = ctx.from.id;
    const username = ctx.from.username;

    if (!username) {
        return ctx.reply("You need a Telegram username to use this bot.");
    }

    users[username] = { id: userId, wallet: walletKey };

    // Initialize + delegate username deposit. Safe to call multiple times.
    await ensureUsernameDeposit(username.toLowerCase());

    ctx.reply(`Registered successfully.\nWallet: ${walletKey}`);
});

// /requestPayment @bob 15 dinner split
// Format: /requestPayment @<username> <amount> <...memo>
// The receiver's wallet is looked up from users[], not parsed from the command.
bot.command("requestPayment", async (ctx) => {
    try {
        const args = ctx.message.text.split(" ");
        const targetUsername = args[1]?.replace("@", "");
        const amount = parseFloat(args[2]);
        const memo = args.slice(3).join(" ") || "Payment request";

        if (!targetUsername || isNaN(amount) || amount <= 0) {
            return ctx.reply("Usage: /requestPayment @username <amount> <memo>");
        }

        const requesterUsername = ctx.from.username;
        const requesterData = users[requesterUsername];

        if (!requesterData) {
            return ctx.reply("You need to register first. Use /start <YourWalletAddress>");
        }

        const targetData = users[targetUsername];
        if (!targetData) {
            return ctx.reply(`@${targetUsername} hasn't registered yet. Ask them to run /start first.`);
        }

        // Ensure requester's username deposit is ready to receive funds
        await ensureUsernameDeposit(requesterUsername);

        const requestId = `${requesterUsername}_${Date.now()}`;
        paymentRequests[requestId] = {
            from: requesterUsername,  // will receive payment
            to: targetUsername,       // will pay
            amount,
            memo,
            status: "pending",
        };

        await bot.telegram.sendMessage(
            targetData.id,   // fix: was users[request.from] (object), must be .id
            `💸 *Payment Request*\n\n@${requesterUsername} is requesting *${amount} USDC*\n_"${memo}"_`,
            {
                parse_mode: "Markdown",
                reply_markup: {
                    inline_keyboard: [[
                        { text: "Pay Now ✅", callback_data: `pay_${requestId}` },
                        { text: "Decline ❌", callback_data: `decline_${requestId}` },
                    ]],
                },
            }
        );

        ctx.reply(`Payment request of ${amount} USDC sent to @${targetUsername}`);
    } catch (error) {
        console.error("requestPayment error:", error);
        ctx.reply("Something went wrong. Please try again.");
    }
});

// Inline button handler — Pay or Decline
bot.on("callback_query", async (ctx) => {
    const data = ctx.callbackQuery.data;

    if (data.startsWith("pay_")) {
        const requestId = data.replace("pay_", "");
        const request = paymentRequests[requestId];

        if (!request) return ctx.answerCbQuery("Request not found.");
        if (request.status !== "pending") return ctx.answerCbQuery("Already handled.");

        request.status = "processing";

        try {
            await payToUsername({
                username: request.from,  // receiver's telegram username
                amount: request.amount,
                user: signer.publicKey,
                payer: signer.publicKey,
                user_token_account: signerTokenAccount,
            });

            request.status = "paid";

            await ctx.editMessageText(`Paid ${request.amount} USDC to @${request.from}`);

            // fix: users[request.from] is an object — must use .id for sendMessage
            await bot.telegram.sendMessage(
                users[request.from].id,
                `@${request.to} paid your request of *${request.amount} USDC*!`,
                { parse_mode: "Markdown" }
            );
            await ctx.answerCbQuery("Payment sent!");
        } catch (error) {
            request.status = "pending";
            console.error("pay error:", error);
            await ctx.answerCbQuery("Payment failed. Try again.");
            await ctx.reply(`Payment failed: ${error.message}`);
        }
    }

    if (data.startsWith("decline_")) {
        const requestId = data.replace("decline_", "");
        const request = paymentRequests[requestId];

        if (!request) return ctx.answerCbQuery("Request not found.");
        if (request.status !== "pending") return ctx.answerCbQuery("Already handled.");

        request.status = "declined";

        await ctx.editMessageText(`You declined the payment request from @${request.from}`);

        // fix: same — must use .id
        await bot.telegram.sendMessage(
            users[request.from].id,
            `@${request.to} declined your request of ${request.amount} USDC.`
        );
        await ctx.answerCbQuery("Request declined.");
    }
});

// Debug command: manually undelegate sender deposit if stuck
bot.command("undelegate", async (ctx) => {
    try {
        await sdkClient.undelegateDeposit({
            user: signer.publicKey,
            tokenMint,
            payer: signer.publicKey,
            sessionToken: null,
            magicProgram: MAGIC_PROGRAM_ID,
            magicContext: MAGIC_CONTEXT_ID,
        });
        ctx.reply("Undelegated successfully.");
    } catch (e) {
        ctx.reply(`Error: ${e.message}`);
        console.error(e);
    }
});

bot.launch();
console.log("Bot started successfully.");

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));