let registrationMissionComplete = false;
let missionSubmitting = false;

const MAX_MISSION_LEVEL = 1000;

function normalizeMissionAnswer(value) {
    return value.trim().replace(/\s+/g, "").toUpperCase();
}

function rotateMissionText(value) {
    return value.replace(/[A-Za-z]/g, character => {
        const base = character <= "Z" ? 65 : 97;
        return String.fromCharCode((character.charCodeAt(0) - base + 13) % 26 + base);
    });
}

function encodeMissionHex(value) {
    return Array.from(new TextEncoder().encode(value), byte =>
        byte.toString(16).padStart(2, "0")
    ).join("").toUpperCase();
}

function getLevelMission(level) {
    if (level === 1) {
        return {
            title: "المستوى 1: تدقيق مصرف تجريبي",
            category: "محاكاة أمنية دفاعية",
            description: "في هذا السجل الخيالي، حدّد رقم العملية التي يجب تعليقها للمراجعة: عملية معلّمة كغير طبيعية ولم تكتمل مراجعتها.",
            payload: "DEMO BANK // OFFLINE LAB\nCASE LAB-21 | owner=verified | transfer=flagged | review=pending\nCASE LAB-22 | owner=unverified | transfer=normal | review=approved\nCASE LAB-23 | owner=verified | transfer=normal | review=approved\n\nاكتب رقم الحالة التي تحتاج مراجعة.",
            answer: "LAB-21"
        };
    }

    if (level === 2) {
        return {
            title: "المستوى 2: ربط سجلات التدقيق",
            category: "تحليل متعدد الخطوات",
            description: "اربط السجلات حسب رقم الحالة. ابحث عن الحالة التي اجتمع فيها تحقق المالك، وموافقة المراجع، وتحويل معلّم للمراجعة. البيانات كلها وهمية.",
            payload: "DEMO BANK // OFFLINE LAB\nIDENTITY: A4=VERIFIED, B7=VERIFIED, C9=UNVERIFIED, D2=VERIFIED\nREVIEW:   C9=APPROVED, B7=APPROVED, A4=APPROVED, D2=PENDING\nTRANSFER: D2=FLAGGED, A4=NORMAL, C9=FLAGGED, B7=FLAGGED\n\nاكتب رقم الحالة المطابقة للشروط الثلاثة.",
            answer: "B7"
        };
    }

    const flag = `FLAG{DC-${String(level).padStart(4, "0")}}`;
    const category = level % 4;

    if (category === 1) {
        return {
            title: `المستوى ${level}: فك التشفير المتدرج`,
            category: "Base64 + ROT13",
            description: "فك ترميز Base64 أولاً، ثم استخدم ROT13 للوصول إلى العلم.",
            payload: btoa(rotateMissionText(flag)),
            answer: flag
        };
    }
    if (category === 2) {
        return {
            title: `المستوى ${level}: قراءة أثر Hex`,
            category: "تحليل البيانات",
            description: "حوّل القيم الست عشرية إلى نص ASCII لاستخراج العلم.",
            payload: encodeMissionHex(flag),
            answer: flag
        };
    }
    if (category === 3) {
        return {
            title: `المستوى ${level}: تحليل سلسلة معكوسة`,
            category: "هندسة عكسية",
            description: "اعكس ترتيب الأحرف في السلسلة المعروضة.",
            payload: Array.from(flag).reverse().join(""),
            answer: flag
        };
    }
    return {
        title: `المستوى ${level}: فحص بيانات جلسة`,
        category: "تحليل Base64",
        description: "فك Base64 ثم استخرج قيمة العلم بعد علامة =.",
        payload: btoa(`MISSION_FLAG=${flag}`),
        answer: flag
    };
}

function solveRegistrationMission() {
    const answer = document.getElementById("registration-answer");
    const status = document.getElementById("registration-mission-status");
    if (normalizeMissionAnswer(answer.value) !== "LAB-ACCESS") {
        status.textContent = "الإجابة غير صحيحة. اختر الطلب الذي اجتاز التحقق من المالك وموافقة المراجع.";
        status.classList.add("error");
        return;
    }

    registrationMissionComplete = true;
    status.textContent = "أحسنت! تم فتح إنشاء الحساب.";
    status.classList.remove("error");
    document.getElementById("registration-gate").classList.add("passed");
    document.getElementById("registration-gate").style.display = "none";
    document.getElementById("register-form").style.display = "block";
}

async function loadMission() {
    const card = document.getElementById("mission-card");
    const status = document.getElementById("mission-status");
    card.replaceChildren();
    status.textContent = "";

    if (!currentUser) {
        card.textContent = "سجّل الدخول لعرض مهام المستوى.";
        return;
    }

    const level = Math.max(1, Number(currentUser.level) || 1);
    if (level >= MAX_MISSION_LEVEL) {
        const complete = document.createElement("div");
        complete.className = "mission-complete";
        complete.textContent = "وصلت إلى أعلى مستوى. أحسنت!";
        card.appendChild(complete);
        return;
    }

    const mission = getLevelMission(level);
    const badge = document.createElement("span");
    badge.className = "cat-badge";
    badge.textContent = mission.category;
    const title = document.createElement("h2");
    title.textContent = mission.title;
    const description = document.createElement("p");
    description.textContent = mission.description;
    const payloadLabel = document.createElement("p");
    payloadLabel.className = "mission-payload-label";
    payloadLabel.textContent = "بيانات المهمة";
    const payload = document.createElement("pre");
    payload.className = "hint-box";
    payload.textContent = mission.payload;
    const form = document.createElement("div");
    form.className = "mission-answer-row";
    const input = document.createElement("input");
    input.id = "mission-answer";
    input.type = "text";
    input.autocomplete = "off";
    input.placeholder = "اكتب العلم المستخرج";
    input.setAttribute("aria-label", "إجابة المهمة");
    input.addEventListener("keydown", event => {
        if (event.key === "Enter") submitMissionAnswer();
    });
    const submit = document.createElement("button");
    submit.type = "button";
    submit.className = "neon-btn";
    submit.textContent = "تحقق وارفع المستوى";
    submit.addEventListener("click", submitMissionAnswer);
    form.append(input, submit);
    card.append(badge, title, description, payloadLabel, payload, form);
}

async function submitMissionAnswer() {
    if (missionSubmitting || !currentUser) return;
    const input = document.getElementById("mission-answer");
    const status = document.getElementById("mission-status");
    const level = Math.max(1, Number(currentUser.level) || 1);
    const mission = getLevelMission(level);
    if (normalizeMissionAnswer(input.value) !== mission.answer) {
        status.textContent = "الإجابة غير صحيحة. راجع نوع التحويل وحاول مرة أخرى.";
        status.classList.add("error");
        return;
    }

    missionSubmitting = true;
    status.classList.remove("error");
    status.textContent = "جارٍ حفظ تقدمك...";
    try {
        const nextLevel = await advanceFirebaseUserLevel(level + 1);
        currentUser.level = nextLevel;
        document.getElementById("my-level").textContent = nextLevel;
        await loadMission();
        status.textContent = `إجابة صحيحة! وصلت إلى المستوى ${nextLevel}.`;
    } catch (error) {
        status.textContent = error.message;
        status.classList.add("error");
    } finally {
        missionSubmitting = false;
    }
}
