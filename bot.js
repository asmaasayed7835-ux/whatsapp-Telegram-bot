import TelegramBot from "node-telegram-bot-api";
import { makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion } from "@whiskeysockets/baileys";
import fs from "fs";

// ===================== إعدادات عامة =====================
const TELEGRAM_TOKEN = "8374786361:AAHe7SL1sH8Z-kuDfTu4CpyKv5jIBNS2sFg";
const adminId = 6047740509; // ضع ID التليجرام الخاص بك
const bot = new TelegramBot(TELEGRAM_TOKEN, { polling: true });

// ===================== بيانات المستخدمين والمحفوظات =====================
let users = {};
if (fs.existsSync("users.json")) users = JSON.parse(fs.readFileSync("users.json"));

let sentNumbers = [];
if (fs.existsSync("sent_numbers.json")) sentNumbers = JSON.parse(fs.readFileSync("sent_numbers.json"));

function saveUsers() { fs.writeFileSync("users.json", JSON.stringify(users, null, 2)); }
function saveSentNumbers() { fs.writeFileSync("sent_numbers.json", JSON.stringify(sentNumbers, null, 2)); }

// ===================== WhatsApp Client =====================
let sock;
let autoMessagesStarted = false; 

async function startWhatsApp() {
    const { state, saveCreds } = await useMultiFileAuthState("./auth");
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({ 
        version, 
        auth: state,
        browser: ['Chrome', 'Chromium'],
        // تم إزالة printQRInTerminal لتجنب التحذير، والاعتماد على pairingCode
    });

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (update) => {
        const { connection, pairingCode } = update;

        // 💡 إرسال كود الربط للمستخدمين الجدد أو غير المرتبطين 
        if (pairingCode) {
            console.log("🔗 كود الربط:", pairingCode);
            for (const chatId in users) {
                const user = users[chatId];
                
                // يتم إرسال الكود إذا كان لديه رقم AND لم يتم إرسال كود له مسبقاً في هذه الجلسة
                if (user.phone && !user.isLinked) { 
                    try {
                        await bot.sendMessage(
                            chatId,
                            `🔗 كود ربط WhatsApp الخاص بك:\n\n\`${pairingCode}\`\n\nضعه في: واتساب → الأجهزة المرتبطة → ربط باستخدام الكود`,
                            { parse_mode: "Markdown" }
                        );
                        
                        // نغير الحالة لـ true لمنع إرسال الكود في كل تحديث لنفس المستخدم 
                        // حتى يقوم هو بتغييرها لـ false عبر زر 'ربط حسابي' إذا فشل.
                        user.isLinked = true; 
                        saveUsers();
                        
                        console.log(`✅ Sent pairing code to Telegram ID: ${chatId}`);
                    } catch (e) {
                        console.error(`❌ Failed to send pairing code to ${chatId}:`, e.message);
                    }
                }
            }
        }

        if (connection === "open") {
            console.log("🔥 WhatsApp Connected Successfully!");
            await bot.sendMessage(adminId, "🔥 تم ربط WhatsApp بنجاح!");
            
            // بدء دورة الرسائل التلقائية فقط عند فتح الاتصال لأول مرة
            if (!autoMessagesStarted) {
                startAutoMessages();
                autoMessagesStarted = true;
            }
        }

        if (connection === "close") {
            console.log("⚠️ WhatsApp Disconnected. Reconnecting...");
            autoMessagesStarted = false; 
            startWhatsApp();
        }
    });
}

// ابدأ عملية الاتصال بـ WhatsApp
startWhatsApp();

// ===================== واجهة المستخدم (Telegram) =====================

// معالجة أمر /start
bot.onText(/\/start/, (msg) => {
    const chatId = msg.chat.id;
    // التأكد من تسجيل المستخدم إذا كان جديداً
    if (!users[chatId]) {
        users[chatId] = { phone: null, emoji: "❤️", isLinked: false, time: new Date().toISOString() };
        saveUsers();
    }
    mainMenu(chatId);
});

// معالجة الرسائل العامة الأخرى
bot.on("message", (msg) => {
    const chatId = msg.chat.id;
    
    // تجاهل الأوامر
    if (msg.text && (msg.text.startsWith('/start') || msg.text.startsWith('/admin') || msg.text.startsWith('/'))) {
        return; 
    }

    // التأكد من تسجيل المستخدم إذا كان جديداً
    if (!users[chatId]) users[chatId] = { phone: null, emoji: "❤️", isLinked: false, time: new Date().toISOString() };
    saveUsers();
    
    // إذا لم يكن أمراً، أظهر القائمة الرئيسية
    mainMenu(chatId);
});


function mainMenu(chatId) {
    bot.sendMessage(chatId, "👋 مرحباً بك في بوت WhatsApp", {
        reply_markup: {
            inline_keyboard: [
                [{ text: "🔗 ربط حسابي", callback_data: "link" }, { text: "📂 حساباتي", callback_data: "accounts" }],
                [{ text: "😎 تغيير الايموجي", callback_data: "change_emoji" }, { text: "👨‍💻 المطور", callback_data: "developer" }]
            ]
        }
    });
}

// ===================== التعامل مع الأزرار =====================
bot.on("callback_query", async (query) => {
    const chatId = query.message.chat.id;
    const data = query.data;

    if (!users[chatId]) users[chatId] = { phone: null, emoji: "❤️", isLinked: false, time: new Date().toISOString() };
    saveUsers();
    
    bot.answerCallbackQuery(query.id); 

    if (data === "link") {
        bot.sendMessage(chatId, "📞 أرسل رقم WhatsApp بدون رمز الدولة (مثال: 9665xxxxxxxx):");
        
        bot.once("message", async (msg) => {
            const number = msg.text.replace(/[^0-9]/g, ""); 
            
            if (number.length < 9) {
                return bot.sendMessage(chatId, "❌ يبدو أن الرقم غير صحيح. يرجى إرساله مجدداً.");
            }

            users[chatId].phone = number;
            users[chatId].time = new Date().toISOString();
            // 💡 إعادة تعيين isLinked لـ false لطلب كود ربط جديد في المرة القادمة التي يتم فيها توليد كود
            users[chatId].isLinked = false; 
            saveUsers();
            
            await bot.sendMessage(chatId, `✅ تم تسجيل الرقم: ${number}.\n\n⚠️ يرجى ملاحظة أن كود الربط سيتم إرساله في أقرب وقت بمجرد اتصال واتساب أو توليد كود جديد.`);
        });
    }

    if (data === "accounts") {
        const status = users[chatId].isLinked ? "✅ مرتبط (تم إرسال الكود)" : "❌ غير مرتبط (اضغط ربط لتلقي الكود)";
        bot.sendMessage(chatId, `📂 حساباتك:\n☎️ الرقم: ${users[chatId].phone || "لا يوجد"}\n🔗 حالة الربط: ${status}\n⏰ آخر استخدام: ${users[chatId].time}`);
    }

    if (data === "change_emoji") {
        bot.sendMessage(chatId, "🙂 أرسل الايموجي الجديد:");
        bot.once("message", (msg) => {
            if (msg.text.length > 20) {
                 return bot.sendMessage(chatId, "❌ يجب أن يكون المدخل إيموجي قصير أو رمز.");
            }
            users[chatId].emoji = msg.text;
            saveUsers();
            bot.sendMessage(chatId, `✅ تم تغيير الايموجي إلى: ${msg.text}`);
        });
    }

    if (data === "developer") {
        bot.sendMessage(chatId, "👨‍💻 المطور: @K_e_m_o000");
    }
});

// ===================== أوامر الأدمن =====================
bot.onText(/\/admin/, (msg) => {
    if (msg.chat.id !== adminId) return;
    bot.sendMessage(adminId,
        "👑 قائمة الأدمن\n\n/users : عرض جميع المستخدمين\n/stats : عدد المستخدمين\n/delete <ID> : حذف مستخدم\n/notify <msg> : إرسال رسالة لكل المستخدمين"
    );
});

bot.onText(/\/users/, (msg) => {
    if (msg.chat.id !== adminId) return;
    let out = "📊 جميع المستخدمين:\n\n";
    Object.keys(users).forEach((id) => {
        out += `🆔 ID: ${id}\n☎️ رقم: ${users[id].phone || "N/A"}\n⏰ آخر استخدام: ${users[id].time}\n\n`;
    });
    bot.sendMessage(adminId, out);
});

bot.onText(/\/stats/, (msg) => {
    if (msg.chat.id !== adminId) return;
    bot.sendMessage(adminId, `📊 عدد المستخدمين: ${Object.keys(users).length}`);
});

bot.onText(/\/delete (.+)/, (msg, match) => {
    if (msg.chat.id !== adminId) return;
    const id = match[1];
    if (users[id]) {
        delete users[id];
        saveUsers();
        bot.sendMessage(adminId, `✅ تم حذف المستخدم: ${id}`);
    } else bot.sendMessage(adminId, "❌ هذا المستخدم غير موجود");
});

bot.onText(/\/notify (.+)/, (msg, match) => {
    if (msg.chat.id !== adminId) return;
    const text = match[1];
    Object.keys(users).forEach((id) => {
        try {
            bot.sendMessage(id, `📢 إشعار من المطور:\n\n${text}`);
        } catch (e) {
            console.error(`Failed to send notification to ${id}:`, e.message);
        }
    });
    bot.sendMessage(adminId, "✅ تم إرسال الإشعار لكل المستخدمين");
});

// ===================== رسائل تلقائية + ستوري =====================
function startAutoMessages() {
    const twelveHours = 12 * 60 * 60 * 1000;

    const runCycle = async () => {
        console.log("🚀 Starting new auto-message cycle...");
        
        // تفريغ قائمة الأرقام المرسل إليها لبدء دورة جديدة
        sentNumbers = [];
        saveSentNumbers();

        for (const id in users) {
            const number = users[id].phone;
            // التحقق من وجود الرقم وربط الواتساب (افتراضاً أن isLinked تعني نجاح إرسال كود الربط)
            if (number && users[id].isLinked) { 
                try {
                    const jid = number + "@s.whatsapp.net";
                    
                    const messageText = `story_karimbot@ ${users[id].emoji}`; 
                    
                    await sock.sendMessage(jid, { text: messageText });
                    sentNumbers.push(number);
                    saveSentNumbers();
                    
                    console.log(`✅ Sent message to: ${number}`);
                    
                    // انتظار عشوائي لتقليل خطر الحظر (5-15 ثانية)
                    const delay = Math.floor(Math.random() * 10000) + 5000; 
                    await new Promise(r => setTimeout(r, delay));
                    
                } catch (err) { 
                    console.error(`❌ Failed to send message to ${number}:`, err.message); 
                }
            }
        }
        console.log("🏁 Auto-message cycle finished.");
    };

    // تشغيل الدورة الأولى
    runCycle(); 

    // تكرار الدورة كل 12 ساعة
    setInterval(runCycle, twelveHours);
}

