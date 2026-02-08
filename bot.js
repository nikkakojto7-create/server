const { WebhookClient, EmbedBuilder } = require('discord.js');
const fs = require('fs');

// Provided Webhook URL (Consider moving this to process.env.DISCORD_WEBHOOK_URL for security)
const WEBHOOK_URL = 'https://discord.com/api/webhooks/1380647394768851074/w-7PHDNOVLyCFPVtL_d2cc3eZJZ5-kQzZK2M9uGur59T2a4mP7451ekzi1Ntmk2rxizO';

const webhookClient = new WebhookClient({ url: WEBHOOK_URL });

// Function to send the donation notification via Webhook
const sendDonationRequest = async (donation) => {
  try {
    const embed = new EmbedBuilder()
      .setColor(0x3b82f6) // Blue for PENDING
      .setTitle('🔔 Новый платёж на проверку')
      .setDescription('Поступила новая заявка на пополнение баланса.')
      .addFields(
        { name: '🆔 ID Заявки', value: `#${donation.id}`, inline: true },
        { name: '👤 Игрок', value: `\`${donation.steam_id}\``, inline: true },
        { name: '💳 Метод', value: donation.payment_method, inline: true },
        { name: '💰 Сумма', value: `${donation.amount}`, inline: true },
        { name: '📈 Начисление (x2)', value: `**${donation.amount_with_bonus} IGC**`, inline: true },
        { name: '🕒 Статус', value: '⏳ На проверке (PENDING)', inline: false }
      )
      .setFooter({ text: 'KyivRP Donation System', iconURL: 'https://files.catbox.moe/gtxrxg.png' })
      .setTimestamp();

    // Check if file exists before trying to send it
    // On cloud hosting (Render/Heroku), files are ephemeral. 
    // If the server restarted, the file might be gone.
    let files = [];
    if (donation.screenshot_url && fs.existsSync(donation.screenshot_url)) {
        files = [donation.screenshot_url];
    } else {
        embed.addFields({ name: '⚠️ Скриншот', value: 'Файл не найден (возможно удален сервером)', inline: false });
    }

    await webhookClient.send({
      username: 'KyivRP Donate Bot',
      avatarURL: 'https://files.catbox.moe/gtxrxg.png',
      embeds: [embed],
      files: files,
    });
    
    console.log(`✅ Notification sent to Discord for Donation #${donation.id}`);
  } catch (error) {
    console.error('❌ Error sending Discord webhook:', error);
  }
};

// Export only the send function
module.exports = { sendDonationRequest };