import { config } from "dotenv";
import { Telegraf } from "telegraf";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  ER_VALIDATOR,
  LoyalPrivateTransactionsClient,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
} from "@loyal-labs/private-transactions";

const signer = Keypair.fromSecretKey(Uint8Array.from([...secretBytes]));
const tokenMint = new PublicKey("<token-mint>");

const client = await LoyalPrivateTransactionsClient.fromConfig({
  signer,
  baseRpcEndpoint: "https://api.devnet.solana.com",
  // Mainnet: https://mainnet-tee.magicblock.app
  // Devnet: https://tee.magicblock.app
  ephemeralRpcEndpoint: "// Devnet: https://tee.magicblock.app",
  ephemeralWsEndpoint: "wss://mainnet-tee.magicblock.app",
});



config({
    path: ".env"
})

const bot = new Telegraf(process.env.BOT_TOKEN)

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
    const amount = args[2]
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
                    {text: 'Pay Now ✅', callback_data: 'pay_${requestId}'},
                    {text: 'Decline ❌ ',callback_data: 'decline_${requestId}'}
                ]]
            }
          }
    )

    ctx.reply(`Request for ${amount} sent to @${targetUsername}`)
   } catch (error) {
        console.log(error);
        
   }
})

bot.command('pay', async(ctx) => {
    ctx.reply('Feature under development. Thanks for your patience');
})




bot.launch()
console.log("Bot Started Succesfully..")

