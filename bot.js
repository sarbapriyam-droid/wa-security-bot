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

// ==========================================
// PRIVATE MODE SETTINGS
// ==========================================
const PRIVATE_MODE = true; 

// Add allowed group JIDs here (use !id in the group to get its JID)
const ALLOWED_GROUPS = [
    '120363432037670713@g.us',
];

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
        res.end('Bot Active & Private Mode Ready\n');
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
            console.log('QR CODE READY on web URL!');
        }
        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            if (statusCode !== DisconnectReason.loggedOut) setTimeout(startBot, 5000);
        } else if (connection === 'open') {
            currentQR = null;
            console.log('BOT CONNECTED!');
        }
    });

    // 1. Auto Welcome Event (With Profile Picture / DP & Full Bold Text)
    sock.ev.on('group-participants.update', async (update) => {
        try {
            const { id, participants, action } = update;
            if (PRIVATE_MODE && !ALLOWED_GROUPS.includes(id)) return;
            if (action !== 'add') return;

            const metadata = await sock.groupMetadata(id);
            const groupName = metadata.subject || 'this group';
            const memberCount = metadata.participants.length;

            for (const participant of participants) {
                const userId = typeof participant === 'string' ? participant : participant.id;
                if (!userId) continue;

                const userNumber = userId.split('@')[0];
                const welcomeText = `🌹🫶 *@${userNumber}* 💐\n` +
                    `*Welcome to ${groupName}* 🤍🌷\n\n` +
                    `*We are happy to share this space with you* 🌷✨\n` +
                    `*Let’s keep the group alive with kindness and smiles* 🌸💞\n` +
                    `*Welcome once again and enjoy your stay* 🥰🍃\n\n` +
                    `*Member :- ${memberCount}* 👊🎀\n\n` +
                    `> ✦ *From :- 𝐕ᴀᴍᴘɪʀᴇ(𓋜"𝐎ᴡɴᴇʀ  )* ✦`;

                // Fetch user's profile picture (fallback to group DP if locked)
                let ppUrl = null;
                try {
                    ppUrl = await sock.profilePictureUrl(userId, 'image');
                } catch (e) {
                    try {
                        ppUrl = await sock.profilePictureUrl(id, 'image');
                    } catch (err) {}
                }

                if (ppUrl) {
                    await sock.sendMessage(id, {
                        image: { url: ppUrl },
                        caption: welcomeText,
                        mentions: [userId]
                    });
                } else {
                    await sock.sendMessage(id, {
                        text: welcomeText,
                        mentions: [userId]
                    });
                }
            }
        } catch (err) {}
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

        // Universal AI Chat Command (!ai - Auto-Detects Available Gemini Model for Your Key)
        if (lowerText === '!ai' || lowerText.startsWith('!ai ')) {
            if (!isGroup) return;

            try {
                const metadata = await sock.groupMetadata(remoteJid);
                const sender = msg.key.participant || msg.participant;

                const senderParticipant = metadata.participants.find(p => p.id === sender);
                const isAdmin = senderParticipant && (senderParticipant.admin === 'admin' || senderParticipant.admin === 'superadmin');

                // Allow only Group Admins and the Bot Connected Number
                if (!isAdmin && !msg.key.fromMe) return;

                const prompt = trimmedText.replace(/^!ai/i, '').trim();
                if (!prompt) {
                    await sock.sendMessage(remoteJid, { text: 'Please enter a prompt. Example: !ai Write a short poem' }, { quoted: msg });
                    return;
                }

                const apiKey = process.env.GEMINI_API_KEY;
                if (!apiKey) {
                    await sock.sendMessage(remoteJid, { text: 'AI is not configured yet. Missing GEMINI_API_KEY.' }, { quoted: msg });
                    return;
                }

                // Dynamically fetch models enabled for this specific API key
                const listRes = await axios.get(
                    `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`,
                    { timeout: 10000 }
                );

                const availableModels = (listRes.data?.models || [])
                    .filter(m =>
                        m.supportedGenerationMethods?.includes('generateContent') &&
                        m.name.includes('gemini') &&
                        !m.name.includes('2.5') &&
                        !m.name.includes('2.0') &&
                        !m.name.includes('embedding') &&
                        !m.name.includes('imagen') &&
                        !m.name.includes('tts')
                    )
                    .map(m => m.name.replace('models/', ''));

                // Prioritize fast Flash/Lite models first
                availableModels.sort((a, b) => {
                    const score = (name) => (name.includes('lite') ? 1 : name.includes('flash') ? 2 : 3);
                    return score(a) - score(b);
                });

                if (availableModels.length === 0) {
                    availableModels.push('gemini-3.8-flash');
                }

                let aiReply = null;
                let lastError = 'No active AI model responded.';

                for (const model of availableModels) {
                    try {
                        const response = await axios.post(
                            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
                            {
                                contents: [{ parts: [{ text: prompt }] }]
                            },
                            {
                                headers: { 'Content-Type': 'application/json' },
                                timeout: 20000
                            }
                        );

                        aiReply = response.data?.candidates?.[0]?.content?.parts?.[0]?.text;
                        if (aiReply) break;
                    } catch (err) {
                        lastError = `[${model}] ${err.response?.data?.error?.message || err.message}`;
                    }
                }

                if (aiReply) {
                    await sock.sendMessage(remoteJid, { text: aiReply.trim() }, { quoted: msg });
                } else {
                    await sock.sendMessage(remoteJid, { text: `AI Error: ${lastError}` }, { quoted: msg });
                }
            } catch (err) {
                await sock.sendMessage(remoteJid, { text: `AI Error: ${err.response?.data?.error?.message || err.message}` }, { quoted: msg });
            }
            return;
        }
        // Group Close (!GC OFF) & Group Open (!GC ONN) Commands - All Groups Where Sender & Bot Are Admins
        if (lowerText === '!gc off' || lowerText === '!gc onn') {
            if (!isGroup) return;

            try {
                const metadata = await sock.groupMetadata(remoteJid);
                const sender = msg.key.participant || msg.participant;

                // Allow only Group Admins and the Bot Owner
                const senderParticipant = metadata.participants.find(p => p.id === sender);
                const isAdmin = senderParticipant && (senderParticipant.admin === 'admin' || senderParticipant.admin === 'superadmin');

                if (!isAdmin && !msg.key.fromMe) {
                    await sock.sendMessage(remoteJid, { text: 'Only group admins can use this command.' }, { quoted: msg });
                    return;
                }

               // Check if bot is admin in this group (supports both JID and LID)
                const myNum = sock.user.id.split(':')[0].split('@')[0];
                const myLid = sock.user.lid ? sock.user.lid.split(':')[0].split('@')[0] : '';
                const botParticipant = metadata.participants.find(p => {
                    const pNum = p.id.split(':')[0].split('@')[0];
                    return pNum === myNum || (myLid && pNum === myLid);
                });
                if (botParticipant && botParticipant.admin !== 'admin' && botParticipant.admin !== 'superadmin') {
                    await sock.sendMessage(remoteJid, { text: 'Please make the bot an admin first to change group settings.' }, { quoted: msg });
                    return;
                }

                if (lowerText === '!gc off') {
                    await sock.groupSettingUpdate(remoteJid, 'announcement');

                    const offMsg = `✨ *Good Night Everyone* 🌝💗🦋\n` +
                        `*আজকের মতো সবাইকে জানাই শুভরাত্রি।* 🌸❤️ *সবাই ভালো থেকো, সুন্দর করে ঘুমাও আর আগামীকাল নতুন উদ্যমে দিনটা শুরু করো।* 🫶🏻💫\n` +
                        `*Sweet Dreams, Take Care & Stay Happy* 🥰🌙💖\n` +
                        `*From:- Owner & Admins*`;

                    await sock.sendMessage(remoteJid, { text: offMsg });
                    await sock.sendMessage(remoteJid, { text: '*GC OFF*' });
                } else if (lowerText === '!gc onn') {
                    await sock.groupSettingUpdate(remoteJid, 'not_announcement');

                    const onMsg = `*Good Morning Everyone 🌝💗 Har Har Mahadev❤️🚩🕉️*\n` +
                        `*From:- Owner & Admins*`;

                    await sock.sendMessage(remoteJid, { text: onMsg });
                    await sock.sendMessage(remoteJid, { text: '*GC ONN*' });
                }
            } catch (err) {
                await sock.sendMessage(remoteJid, { text: `Group Setting Error: ${err.message}` }, { quoted: msg });
            }
            return;
        }

        // 2. JioSaavn Music Command (!play - All Groups, Only Bot Connected Number)
        if (lowerText === '!play' || lowerText.startsWith('!play ')) {
            if (!isGroup || !msg.key.fromMe) return;

            const query = trimmedText.replace(/^!play/i, '').trim();
            if (!query) {
                await sock.sendMessage(remoteJid, { text: 'Please enter a song name. Example: *!play No Cap*' }, { quoted: msg });
                return;
            }

            await sock.sendMessage(remoteJid, { text: `Searching JioSaavn: *${query}*...` }, { quoted: msg });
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
                    headers: { 'User-Agent': 'Mozilla/5.0' },
                    timeout: 10000
                });

                let data = searchRes.data;
                if (typeof data === 'string') data = JSON.parse(data.trim());

                const song = data?.results?.[0];
                if (!song) {
                    await sock.sendMessage(remoteJid, { text: 'Song not found!' }, { quoted: msg });
                    return;
                }

                const songTitle = (song.song || song.title || 'Track')
                    .replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
                const songArtist = song.primary_artists || song.more_info?.primary_artists || 'Artist';

                await sock.sendMessage(remoteJid, { text: `Sending *${songTitle}* (${songArtist})...` }, { quoted: msg });

                const encUrl = song.more_info?.encrypted_media_url || song.encrypted_media_url;
                if (!encUrl) throw new Error('Media URL missing');

                let cdnUrl = decryptSaavnUrl(encUrl);
                const streamUrl = cdnUrl.replace(/_96\.mp4/, '_160.mp4');

                const downloadStream = await axios({ method: 'GET', url: streamUrl, responseType: 'stream', timeout: 25000 });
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
                await sock.sendMessage(remoteJid, { text: `Failed: ${err.message}` }, { quoted: msg });
            } finally {
                if (fs.existsSync(tempFilePath)) try { fs.unlinkSync(tempFilePath); } catch (e) {}
                if (global.gc) global.gc();
            }
            return;
        }

        // 3. YouTube Audio Command (!yt - All Groups, Only Bot Connected Number)
        if (lowerText === '!yt' || lowerText.startsWith('!yt ')) {
            if (!isGroup || !msg.key.fromMe) return;

            const query = trimmedText.replace(/^!yt/i, '').trim();
            if (!query) {
                await sock.sendMessage(remoteJid, { text: 'Please enter a song name or YouTube link. Example: *!yt Kaatilana Talwiinder*' }, { quoted: msg });
                return;
            }

            await sock.sendMessage(remoteJid, { text: `Searching YouTube: *${query}*...` }, { quoted: msg });
            const tempYtPath = path.join(__dirname, `temp_yt_${Date.now()}.m4a`);

            try {
                let videoUrl = query;
                let videoTitle = 'YouTube Audio';
                let durationSec = 0;

                if (!ytdl.validateURL(query)) {
                    const searchResult = await yts(query);
                    const video = searchResult.videos?.[0];
                    if (!video) {
                        await sock.sendMessage(remoteJid, { text: 'No video found on YouTube!' }, { quoted: msg });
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
                    await sock.sendMessage(remoteJid, { text: 'Audio longer than 15 minutes is not supported to save server memory.' }, { quoted: msg });
                    return;
                }

                await sock.sendMessage(remoteJid, { text: `Downloading: *${videoTitle}*...` }, { quoted: msg });

                const audioStream = ytdl(videoUrl, { filter: 'audioonly', quality: 'lowestaudio' });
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
                await sock.sendMessage(remoteJid, { text: `YouTube Error: ${err.message}` }, { quoted: msg });
            } finally {
                if (fs.existsSync(tempYtPath)) try { fs.unlinkSync(tempYtPath); } catch (e) {}
                if (global.gc) global.gc();
            }
            return;
        }

        // Private Mode Filter (Commands below this only run in ALLOWED_GROUPS)
        if (PRIVATE_MODE) {
            if (isGroup && !ALLOWED_GROUPS.includes(remoteJid)) return;
            if (!isGroup && !msg.key.fromMe) return;
        }

        // Tag All Members Command (!tag all / !tagall - Group Admins Only)
        if (lowerText === '!tag all' || lowerText.startsWith('!tag all ') || lowerText === '!tagall' || lowerText.startsWith('!tagall ')) {
            if (!isGroup) return;

            try {
                const metadata = await sock.groupMetadata(remoteJid);
                const sender = msg.key.participant || msg.participant;

                // Allow all Group Admins and the Bot Owner
                const senderParticipant = metadata.participants.find(p => p.id === sender);
                const isAdmin = senderParticipant && (senderParticipant.admin === 'admin' || senderParticipant.admin === 'superadmin');

                if (!isAdmin && !msg.key.fromMe) {
                    await sock.sendMessage(remoteJid, { text: 'Only group admins can use the !tag all command.' }, { quoted: msg });
                    return;
                }

                const customMsg = trimmedText.replace(/^!tag\s*all/i, '').trim() || 'Attention everyone!';
                const mentions = metadata.participants.map(p => p.id);

                let tagText = `📢 *${customMsg}*\n\n`;
                for (const p of metadata.participants) {
                    tagText += `➤ @${p.id.split('@')[0]}\n`;
                }

                await sock.sendMessage(remoteJid, {
                    text: tagText.trim(),
                    mentions: mentions
                }, { quoted: msg });
            } catch (err) {
                await sock.sendMessage(remoteJid, { text: `Tag Error: ${err.message}` }, { quoted: msg });
            }
            return;
        }

        // 4. Group Security Checker (Stickers, Links & WhatsApp Channel Forwards)
        if (!isGroup || msg.key.fromMe) return;

        const isSticker = Boolean(msg.message.stickerMessage);

        // Extract text from any message type (text, caption, extended text, etc.)
        const fullContent = [
            msg.message?.conversation,
            msg.message?.extendedTextMessage?.text,
            msg.message?.imageMessage?.caption,
            msg.message?.videoMessage?.caption,
            msg.message?.documentMessage?.caption
        ].filter(Boolean).join(' ');

        // Detect URLs (http, https, www, reels, apps, websites, wa.me, whatsapp.com/channel)
        const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+|wa\.me\/[^\s]+|whatsapp\.com\/channel\/[^\s]+)/i;
        const hasLink = urlRegex.test(fullContent);

        // Detect forwarded posts from WhatsApp Channels (Newsletter JID or forwarded newsletter info)
        const contextInfo = msg.message?.extendedTextMessage?.contextInfo ||
                            msg.message?.imageMessage?.contextInfo ||
                            msg.message?.videoMessage?.contextInfo ||
                            msg.message?.documentMessage?.contextInfo ||
                            msg.message?.stickerMessage?.contextInfo || {};

        const isChannelForward = Boolean(
            contextInfo?.forwardedNewsletterMessageInfo ||
            (contextInfo?.remoteJid && contextInfo.remoteJid.endsWith('@newsletter'))
        );

        if (!isSticker && !hasLink && !isChannelForward) return;

        const sender = msg.key.participant || msg.participant;
        try {
            const metadata = await sock.groupMetadata(remoteJid);
            const myJid = (sock.user.id.split(':')[0] || sock.user.id) + '@s.whatsapp.net';

            // Bot must be a group admin
            const botAdmin = metadata.participants.find(p => p.id === myJid && (p.admin === 'admin' || p.admin === 'superadmin'));
            if (!botAdmin) return;

            // Ignore group admins
            const senderParticipant = metadata.participants.find(p => p.id === sender);
            if (senderParticipant && (senderParticipant.admin === 'admin' || senderParticipant.admin === 'superadmin')) return;

            await sock.groupParticipantsUpdate(remoteJid, [sender], 'remove');
            await sock.sendMessage(remoteJid, { delete: msg.key });

            if (isSticker) {
                await sock.sendMessage(remoteJid, { text: 'Stickers are not allowed in this group.' });
            } else {
                await sock.sendMessage(remoteJid, { text: 'Links and channel posts are not allowed in this group.' });
            }
        } catch (error) {}
    });

    // 5. Auto Group Open (GC ONN) Scheduler at 7:00 AM IST (Only for ALLOWED_GROUPS)
    let lastAutoOpenDate = '';
    setInterval(async () => {
        try {
            const istNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
            const hours = istNow.getHours();
            const minutes = istNow.getMinutes();
            const todayStr = istNow.toDateString();

            // Trigger once every day at 7:00 AM IST
            if (hours === 7 && minutes === 0 && lastAutoOpenDate !== todayStr) {
                lastAutoOpenDate = todayStr;

                for (const groupId of ALLOWED_GROUPS) {
                    try {
                        await sock.groupSettingUpdate(groupId, 'not_announcement');
                        const onMsg = `*Good Morning Everyone 🌝💗 Har Har Mahadev❤️🚩🕉️*\n` +
                            `*From:- Owner & Admins*`;
                        await sock.sendMessage(groupId, { text: onMsg });
                        await sock.sendMessage(groupId, { text: '*GC ONN*' });
                    } catch (err) {}
                }
            }
        } catch (e) {}
    }, 30000);
}

startBot();