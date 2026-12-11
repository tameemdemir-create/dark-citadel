let currentUser = null;
let userAvatarBase64 = "";
let groupAvatarBase64 = "";

const messageKeyCache = new Map();
const messageEncoder = new TextEncoder();
const messageDecoder = new TextDecoder();

async function deriveMessageKey(passphrase) {
    if (typeof passphrase !== "string" || passphrase.length < 8) {
        throw new Error("مفتاح التشفير يجب أن يكون 8 أحرف على الأقل.");
    }
    if (!messageKeyCache.has(passphrase)) {
        const keyMaterial = await crypto.subtle.importKey(
            "raw",
            messageEncoder.encode(passphrase),
            "PBKDF2",
            false,
            ["deriveKey"]
        );
        const keyPromise = crypto.subtle.deriveKey(
            {
                name: "PBKDF2",
                salt: messageEncoder.encode("DARK_CITADEL_CHAT_V1"),
                iterations: 250_000,
                hash: "SHA-256"
            },
            keyMaterial,
            { name: "AES-GCM", length: 256 },
            false,
            ["encrypt", "decrypt"]
        );
        messageKeyCache.set(passphrase, keyPromise);
    }
    return messageKeyCache.get(passphrase);
}

async function encryptMsg(plainText, passphrase) {
    if (typeof plainText !== "string") {
        throw new Error("الرسالة أطول من الحد المسموح.");
    }
    const plaintext = messageEncoder.encode(plainText);
    if (plaintext.length > 12_000) {
        throw new Error("الرسالة أطول من الحد المسموح.");
    }
    const key = await deriveMessageKey(passphrase);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = new Uint8Array(await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        key,
        plaintext
    ));
    const payload = new Uint8Array(iv.length + encrypted.length);
    payload.set(iv);
    payload.set(encrypted, iv.length);
    let binary = "";
    payload.forEach(byte => { binary += String.fromCharCode(byte); });
    return `v1:${btoa(binary)}`;
}

async function decryptMsg(encoded, passphrase) {
    if (typeof encoded !== "string" || !encoded.startsWith("v1:")) {
        throw new Error("صيغة الرسالة غير مدعومة.");
    }
    const binary = atob(encoded.slice(3));
    if (binary.length <= 12) {
        throw new Error("الرسالة المشفرة غير صالحة.");
    }
    const payload = Uint8Array.from(binary, character => character.charCodeAt(0));
    const iv = payload.slice(0, 12);
    const ciphertext = payload.slice(12);
    const key = await deriveMessageKey(passphrase);
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
    return messageDecoder.decode(plaintext);
}

function encodeImage(input, type) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml" || file.size > 500_000) {
        input.value = "";
        alert("اختر صورة صالحة بحجم لا يتجاوز 500 كيلوبايت.");
        return;
    }
    const reader = new FileReader();
    reader.onload = () => {
        if (typeof reader.result !== "string") {
            alert("تعذر قراءة الصورة.");
            return;
        }
        if (type === "user") userAvatarBase64 = reader.result;
        if (type === "group") groupAvatarBase64 = reader.result;
        alert("تم تجهيز الصورة بنجاح!");
    };
    reader.onerror = () => alert("تعذر قراءة الصورة.");
    reader.readAsDataURL(file);
}
