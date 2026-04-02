import { Telegraf } from "telegraf";
import { Keypair,PublicKey,Connection} from "@solana/web3.js";
import {MAGIC_PROGRAM_ID, MAGIC_CONTEXT_ID } from "@loyal-labs/private-transactions";


import { payToUsername ,initHelpers,connection,signer,signer_publicKey} from "./loyalsdkhelpers.js";

console.log(`The publicKey retrieved is: `, signer_publicKey)
const tokenMint = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");

const {client,signerTokenAccount} = await initHelpers()

const bot = new Telegraf(process.env.BOT_TOKEN)
console.log("Token Mint Address : ", tokenMint.toBase58())
const balance = await connection.getTokenAccountBalance(signerTokenAccount, "confirmed")
console.log("Token Account Balance: ",balance.value.amount)

const users = []
const paymentRequests = []

const commands = ['sendMessage','requestPayment','pay']

bot.start((ctx) =>{
    const userId = ctx.from.id 
    const username = ctx.from.username;
    users[username] = userId
    ctx.reply(`Registered! Your ID is: ${userId}`)
})

bot.command('help' , async (ctx) => {
    ctx.reply('Current available commands are: ')
    for (let index = 0; index < commands.length; index++) {
        ctx.reply(`/${commands[index]} \n`);``
    }
})

bot.command('sendMessage', async(ctx) => {
    const args = ctx.message.text.split(' ');
    const targetUsername = args[1]?.replace('@', '');
    
    if(!targetUsername) return ctx.reply('Usage: /sendMessage  @username your_message');

    const targetId = users[targetUsername]

    if(!targetId) return ctx.reply('User not found. Have they started the bot..')
    const message = await bot.telegram.sendMessage(targetId, `Message from ${ctx.from.username} :  ${args.slice(2).join(' ')}`)
    if(!message){
        return ctx.reply("Send Message: /sendMessage @username your_message ")
    }
    ctx.reply('Send Command Succesful...')
})

bot.command('requestPayment', async(ctx) => {
    // requestPayment @bob 15USDC "Message.."
   try {
    const args = ctx.message.text.split(' ');
    const targetUsername = args[1]?.replace('@', '')
    const amount = parseFloat(args[2])
    const memo = args.slice(3).join(' ');

    if (!targetUsername || !amount){
        return ctx.reply('Usage: /requestPayment @username <amount> <memo>');
    }

    const targetId = users[targetUsername]
    if(!targetId){
        return ctx.reply('User not found. Have they started the bot?')
    }

    const requestId = `${ctx.from.username}_${Date.now()}`
    paymentRequests[requestId] = {
        from: ctx.from.username,
        to: targetUsername,
        amount,
        memo,
        status: 'pending'
    };

    await bot.telegram.sendMessage(
        targetId,
        `Payment Request*\n\n${ctx.from.username}* is requesting *${amount}*\n "${memo}"`,
         {
            parse_mode: 'Markdown',
            reply_markup: {
                inline_keyboard: [[
                    {text: 'Pay Now ✅', callback_data: `pay_${requestId}`},
                    {text: 'Decline ❌ ',callback_data: `decline_${requestId}`}
                ]]
            }
          }
    )

    ctx.reply(`Request for ${amount} sent to @${targetUsername}`)
   } catch (error) {
        console.log(error);
        
   }
})

bot.on('callback_query',async (ctx) => {
    const data = ctx.callbackQuery.data 

    if (data.startsWith('pay_')){
        const requestId = data.replace('pay_', '')
        const request = paymentRequests[requestId]

        if (!request) return ctx.answerCbQuery('Request not found')
        if (request.status !== 'pending') return ctx.answerCbQuery('Request already handled')
            
        await payToUsername({
           username:  request.from, 
           tokenMint : tokenMint,
           amount: request.amount,
           user: signer.publicKey,
           payer: signer.publicKey,
           user_token_account: signerTokenAccount
        })

        request.status = 'paid',
        await ctx.editMessageText(`Paid ${request.amount} USDC to @${request.to}`)
        await bot.telegram.sendMessage(
            users[request.from],
            `@${request.to} paid your request of ${request.amount} USDC!`
        )
        await ctx.answerCbQuery('Payment sent')
    }


    if(data.startsWith('decline_')){
        const requestId = data.replace('decline_','')
        const request = paymentRequests[requestId]

        if (!request) return ctx.answerCbQuery('Request not found')
        if (request.status !== 'pending') return ctx.answerCbQuery('Request already handled')

        request.status = 'declined',
         await ctx.editMessageText(`User: ${request.from} declined your request of ${request.amount}`)
        await bot.telegram.sendMessage(
            users[request.from],
            `Your request was declined`
        )
        await ctx.answerCbQuery('Request declined')
    }
})

bot.command('pay', async(ctx) => {
    ctx.reply('Feature under development. Thanks for your patience');
})

try {
    bot.launch()
} catch (error) {
    console.error("Error launching Bot: ",error)
}
console.log("Bot Started Succesfully..")

bot.command('undelegate', async (ctx) => {
    try {
        await client.undelegateDeposit({ 
            user: signer.publicKey, 
            tokenMint, 
            payer: signer.publicKey, 
            sessionToken: null, 
            magicProgram: MAGIC_PROGRAM_ID, 
            magicContext: MAGIC_CONTEXT_ID 
        });
        ctx.reply('✅ Undelegated successfully!');
    } catch (e) {
        ctx.reply(`Error: ${e.message}`);
        console.log(e);
    }
});