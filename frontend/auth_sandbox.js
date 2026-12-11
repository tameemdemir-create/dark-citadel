function toggleEye(inputId, button) {
    const field = document.getElementById(inputId);
    const showPassword = field.type === "password";
    field.type = showPassword ? "text" : "password";
    button.textContent = showPassword ? "إخفاء" : "إظهار";
    button.setAttribute("aria-label", `${showPassword ? "إخفاء" : "إظهار"} كلمة السر`);
}

function showAuthNotice(message, state) {
    const notice = document.getElementById("auth-notice");
    notice.textContent = message;
    notice.dataset.state = state || "info";
}

function switchAuthTab(tab) {
    const registering = tab === "register";
    document.getElementById("login-form").style.display = registering ? "none" : "block";
    document.getElementById("register-form").style.display =
        registering && registrationMissionComplete ? "block" : "none";
    document.getElementById("registration-gate").style.display =
        registering && !registrationMissionComplete ? "block" : "none";
    document.getElementById("tab-login").classList.toggle("active", tab === "login");
    document.getElementById("tab-register").classList.toggle("active", tab === "register");
    showAuthNotice("", "info");
}

async function registerUser() {
    if (!registrationMissionComplete) {
        showAuthNotice("أكمل مهمة فتح الحساب أولاً.", "error");
        return;
    }
    const payload = {
        codename: document.getElementById("reg-user").value.trim(),
        password: document.getElementById("reg-pass1").value,
        confirm: document.getElementById("reg-pass2").value,
        country: document.getElementById("reg-country").value,
        avatar: userAvatarBase64
    };
    try {
        const profile = await createFirebaseAccount(payload);
        showDashboard(profile);
    } catch (error) {
        showAuthNotice(error.message, "error");
    }
}

function showDashboard(user) {
    currentUser = user;
    document.getElementById("auth-wrapper").style.display = "none";
    document.getElementById("dashboard").style.display = "flex";
    document.getElementById("my-name").textContent = user.codename;
    document.getElementById("my-role").style.display = "none";
    document.getElementById("my-country").textContent = user.country || "🌐";
    document.getElementById("my-level").textContent = user.level || 1;
    if (user.avatar) document.getElementById("my-avatar").src = user.avatar;
    else document.getElementById("my-avatar").removeAttribute("src");
    initFirebaseSession();
}

async function loginUser() {
    const payload = {
        codename: document.getElementById("login-user").value.trim(),
        password: document.getElementById("login-pass").value
    };
    try {
        const profile = await loginFirebaseAccount(payload);
        showDashboard(profile);
    } catch (error) {
        showAuthNotice(error.message, "error");
    }
}

async function logoutUser() {
    try {
        stopFirebaseSubscriptions();
        closeActiveChannel();
        await logoutFirebaseAccount();
        currentUser = null;
        document.getElementById("dashboard").style.display = "none";
        document.getElementById("auth-wrapper").style.display = "block";
        document.getElementById("chat-messages").replaceChildren();
    } catch (error) {
        alert(error.message);
    }
}

async function restoreSession() {
    const notice = document.getElementById("auth-notice");
    if (localMode) {
        notice.textContent = "وضع محلي: البيانات محفوظة على هذا المتصفح فقط.";
        try {
            const user = await loadLocalSession();
            if (user) showDashboard(user);
        } catch (error) {
            notice.textContent = error.message;
        }
        return;
    }
    if (!firebaseReady) {
        notice.textContent = "أكمل إعداد Firebase في frontend/firebase_config.js أولاً.";
        return;
    }
    try {
        const authUser = await new Promise(resolve => {
            let unsubscribe = () => {};
            unsubscribe = fbAuth.onAuthStateChanged(user => {
                unsubscribe();
                resolve(user);
            }, () => resolve(null));
        });
        if (!authUser) return;
        const profile = await loadFirebaseProfile(authUser.uid);
        showDashboard(profile);
    } catch (error) {
        notice.textContent = `تعذر استعادة الجلسة: ${error.message}`;
    }
}

document.addEventListener("DOMContentLoaded", restoreSession);
