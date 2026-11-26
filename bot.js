const { 
    default: makeWASocket, 
    useMultiFileAuthState, 
    DisconnectReason,
    fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const http = require('http');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const crypto = require('crypto');
const { execSync } = require('child_process');
const yts = require('yt-search');
const ytdl = require('@distube/ytdl-core');

let currentQR = null;
const PORT = process.env.PORT || 8080;


http.createServer((req, res) => {
    if (currentQR) {
        const qrImgUrl = `https://api.qrserver.com/v1/create-qr-code/?size=320x320&data=${encodeURIComponent(currentQR)}`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
            <html>
                <body style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:95vh;font-family:sans-serif;background:#111;color:#fff;">
                    <h2>Scan with WhatsApp (Linked Devices)</h2>
                    <div style="background:#fff;padding:16px;border-radius:10px;">
                        <img src="${qrImgUrl}" alt="QR" style="display:block;" />
                    </div>
                    <p style="margin-top:15px;color:#00ff88;">Refreshing every 15s...</p>
                    <script>setTimeout(() => { location.reload(); }, 15000);</script>
                </body>
            </html>
        `);
    } else {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('Bot Active & Optimized (Auto Welcome + !play + !yt)\n');
    }
}).listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
});

function decryptSaavnUrl(encUrl) {
    const key = Buffer.from('38346591', 'utf-8');
    const decipher = crypto.createDecipheriv('des-ecb', key, '');
    let dec = decipher.update(encUrl, 'base64', 'utf8');
    dec += decipher.final('utf8');
    return dec;
}

async function startBot() {
    if (fs.existsSync('auth_info_baileys.zip') && !fs.existsSync('auth_info_baileys/creds.json')) {
        try {
            execSync('unzip -o auth_info_baileys.zip');
        } catch (e) {}
    }

    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
        version,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        auth: state,
        browser: ['Ubuntu', 'Chrome', '20.0.04'],
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 0,
        keepAliveIntervalMs: 15000,
        getMessage: async () => undefined
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            currentQR = qr;
            console.log('👉 QR CODE READY on web URL!');
        }

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
            if (shouldReconnect) {
                setTimeout(startBot, 5000);
            }
        } else if (connection === 'open') {
            currentQR = null;
            console.log('✅ BOT CONNECTED & ACTIVE!');
        }
    });

    // ==========================================
    // 1. Auto Welcome Event 
    // ==========================================
    sock.ev.on('group-participants.update', async (update) => {
        try {
            const { id, participants, action } = update;
            if (action !== 'add') return;

            const metadata = await sock.groupMetadata(id);
            const groupName = metadata.subject || 'this group';

            for (const participant of participants) {
                const userId = typeof participant === 'string' ? participant : participant.id;
                if (!userId) continue;

                const userNumber = userId.split('@')[0];
                const welcomeText = `👋 Welcome *@${userNumber}* to *${groupName}*!\n\n📌 গ্রুপের নিয়মকানুন মেনে চলুন এবং কোনো স্টিকার পাঠাবেন না।`;

                await sock.sendMessage(id, {
                    text: welcomeText,
                    mentions: [userId]
                });
            }
        } catch (err) {
            console.error('Welcome Error:', err.message);
        }
    });

    sock.ev.on('messages.upsert', async (m) => {
        if (m.type !== 'notify') return;
        const msg = m.messages[0];
        if (!msg || !msg.message) return;

        const remoteJid = msg.key.remoteJid;
        const isGroup = remoteJid.endsWith('@g.us');

        const messageText = msg.message?.conversation || 
                            msg.message?.extendedTextMessage?.text || 
                            msg.message?.imageMessage?.caption || '';

        const trimmedText = messageText.trim();
        const lowerText = trimmedText.toLowerCase();

        // ==========================================
        // 2. JioSaavn Music Command (!play)
        // ==========================================
        if (lowerText.startsWith('!play')) {
            const query = trimmedText.replace(/!play/i, '').trim();
            if (!query) {
                await sock.sendMessage(remoteJid, { text: 'গানের নাম লিখুন। যেমন: *!play No Cap*' }, { quoted: msg });
                return;
            }

            await sock.sendMessage(remoteJid, { text: `🔍 Searching JioSaavn: *${query}*...` }, { quoted: msg });
            const tempFilePath = path.join(__dirname, `temp_saavn_${Date.now()}.mp3`);

            try {
                const searchRes = await axios.get('https://www.jiosaavn.com/api.php', {
                    params: {
                        __call: 'search.getResults',
                        _format: 'json',
                        _marker: '0',
                        api_version: '4',
                        ctx: 'web6dot0',
                        n: 1,
                        p: 1,
                        q: query
                    },
                    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
                    timeout: 10000
                });

                let data = searchRes.data;
                if (typeof data === 'string') data = JSON.parse(data.trim());

                const song = data?.results?.[0];
                if (!song) {
                    await sock.sendMessage(remoteJid, { text: '❌ গানটি খুঁজে পাওয়া যায়নি!' }, { quoted: msg });
                    return;
                }

                const songTitle = (song.song || song.title || 'Track')
                    .replace(/&quot;/g, '"')
                    .replace(/&#039;/g, "'")
                    .replace(/&amp;/g, '&');
                const songArtist = song.primary_artists || song.more_info?.primary_artists || 'Artist';

                await sock.sendMessage(remoteJid, { 
                    text: `🎶 Sending *${songTitle}* (${songArtist})...` 
                }, { quoted: msg });

                const encUrl = song.more_info?.encrypted_media_url || song.encrypted_media_url;
                if (!encUrl) throw new Error('Media URL missing');

                let cdnUrl = decryptSaavnUrl(encUrl);
                const streamUrl = cdnUrl.replace(/_96\.mp4/, '_160.mp4');

                const downloadStream = await axios({ 
                    method: 'GET', 
                    url: streamUrl, 
                    responseType: 'stream', 
                    timeout: 25000 
                });

                const writer = fs.createWriteStream(tempFilePath);
                downloadStream.data.pipe(writer);

                await new Promise((resolve, reject) => {
                    writer.on('finish', resolve);
                    writer.on('error', reject);
                });

                await sock.sendMessage(remoteJid, {
                    audio: { url: tempFilePath },
                    mimetype: 'audio/mp4',
                    ptt: false,
                    fileName: `${songTitle}.mp3`
                }, { quoted: msg });

            } catch (err) {
                await sock.sendMessage(remoteJid, { text: `⚠️ Failed: ${err.message}` }, { quoted: msg });
            } finally {
                if (fs.existsSync(tempFilePath)) {
                    try { fs.unlinkSync(tempFilePath); } catch (e) {}
                }
                if (global.gc) global.gc();
            }
            return;
        }

        // ==========================================
        // 3. YouTube Audio Command (!yt)
        // ==========================================
        if (lowerText.startsWith('!yt')) {
            const query = trimmedText.replace(/!yt/i, '').trim();
            if (!query) {
                await sock.sendMessage(remoteJid, { text: 'গানের নাম বা ইউটিউব লিঙ্ক দিন। যেমন: *!yt Kaatilana Talwiinder*' }, { quoted: msg });
                return;
            }

            await sock.sendMessage(remoteJid, { text: `🎬 Searching YouTube: *${query}*...` }, { quoted: msg });
            const tempYtPath = path.join(__dirname, `temp_yt_${Date.now()}.m4a`);

            try {
                let videoUrl = query;
                let videoTitle = 'YouTube Audio';
                let durationSec = 0;

                if (!ytdl.validateURL(query)) {
                    const searchResult = await yts(query);
                    const video = searchResult.videos?.[0];
                    if (!video) {
                        await sock.sendMessage(remoteJid, { text: '❌ ইউটিউবে কোনো ভিডিও পাওয়া যায়নি!' }, { quoted: msg });
                        return;
                    }
                    videoUrl = video.url;
                    videoTitle = video.title;
                    durationSec = video.seconds;
                } else {
                    const info = await ytdl.getBasicInfo(videoUrl);
                    videoTitle = info.videoDetails.title;
                    durationSec = parseInt(info.videoDetails.lengthSeconds || '0');
                }

                if (durationSec > 900) {
                    await sock.sendMessage(remoteJid, { text: '⚠️ ফ্রি সার্ভারের র‍্যাম বাঁচাতে ১৫ মিনিটের বেশি লম্বা অডিও সাপোর্ট করবে না।' }, { quoted: msg });
                    return;
                }

                await sock.sendMessage(remoteJid, { text: `🎧 Downloading: *${videoTitle}*...` }, { quoted: msg });

                const audioStream = ytdl(videoUrl, {
                    filter: 'audioonly',
                    quality: 'lowestaudio'
                });

                const writer = fs.createWriteStream(tempYtPath);
                audioStream.pipe(writer);

                await new Promise((resolve, reject) => {
                    writer.on('finish', resolve);
                    writer.on('error', reject);
                    audioStream.on('error', reject);
                });

                await sock.sendMessage(remoteJid, {
                    audio: { url: tempYtPath },
                    mimetype: 'audio/mp4',
                    ptt: false,
                    fileName: `${videoTitle}.mp3`
                }, { quoted: msg });

            } catch (err) {
                await sock.sendMessage(remoteJid, { text: `⚠️ YouTube Error: ${err.message}` }, { quoted: msg });
            } finally {
                if (fs.existsSync(tempYtPath)) {
                    try { fs.unlinkSync(tempYtPath); } catch (e) {}
                }
                if (global.gc) global.gc();
            }
            return;
        }

        // ==========================================
        // 4. Sticker Security Checker
        // ==========================================
        if (!isGroup || msg.key.fromMe || !msg.message.stickerMessage) return;

        const sender = msg.key.participant || msg.participant;
        try {
            const metadata = await sock.groupMetadata(remoteJid);
            const myJid = (sock.user.id.split(':')[0] || sock.user.id) + '@s.whatsapp.net';

            const botAdmin = metadata.participants.find(p => p.id === myJid && (p.admin === 'admin' || p.admin === 'superadmin'));
            if (!botAdmin) return;

            const senderParticipant = metadata.participants.find(p => p.id === sender);
            if (senderParticipant && (senderParticipant.admin === 'admin' || senderParticipant.admin === 'superadmin')) return;

            await sock.groupParticipantsUpdate(remoteJid, [sender], 'remove');
            await sock.sendMessage(remoteJid, { delete: msg.key });
            await sock.sendMessage(remoteJid, { text: '⚠️ Stickers are not allowed in this group.' });
        } catch (error) {}
    });
}

startBot();