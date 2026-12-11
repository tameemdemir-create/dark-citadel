const LOCAL_DATA_KEY = "darkCitadelLocalDataV1";
const LOCAL_SESSION_KEY = "darkCitadelLocalSessionV1";
const localMessageListeners = new Map();
const localRosterListeners = new Map();
let localFriendRequestListeners = [];

function localEmptyState() {
    return {
        users: {},
        usernames: {},
        requests: {},
        friends: {},
        directs: {},
        groups: {},
        archives: {}
    };
}

function localReadState() {
    let serialized;
    try {
        serialized = localStorage.getItem(LOCAL_DATA_KEY);
    } catch (error) {
        throw new Error("المتصفح منع التخزين المحلي لهذا الملف. افتحه بمتصفح يدعم التخزين المحلي.");
    }
    if (!serialized) return localEmptyState();
    try {
        const state = JSON.parse(serialized);
        const required = ["users", "usernames", "requests", "friends", "directs", "groups", "archives"];
        if (!state || required.some(key => !state[key] || typeof state[key] !== "object")) {
            throw new Error("بيانات التخزين المحلي غير مكتملة.");
        }
        return state;
    } catch (error) {
        throw new Error(`تعذر قراءة بيانات الموقع المحلية: ${error.message}`);
    }
}

function localWriteState(state) {
    try {
        localStorage.setItem(LOCAL_DATA_KEY, JSON.stringify(state));
    } catch (error) {
        if (error.name === "QuotaExceededError") {
            throw new Error("مساحة المتصفح ممتلئة؛ احذف بعض الصور أو المحادثات القديمة.");
        }
        throw new Error(`تعذر حفظ البيانات على هذا الجهاز: ${error.message}`);
    }
}

function localCreateId(prefix) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const suffix = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    return `${prefix}_${suffix}`;
}

function localUserKey(codename) {
    return `u:${codename.trim().toLowerCase()}`;
}

function localPairId(firstUid, secondUid) {
    return `dm_${[firstUid, secondUid].sort().join("__")}`;
}

function localPublicProfile(user) {
    return {
        uid: user.uid,
        codename: user.codename,
        normalizedCodename: user.normalizedCodename,
        country: user.country || "🌐",
        avatar: user.avatar || "",
        level: user.level || 1
    };
}

async function localPasswordHash(password, salt) {
    if (!crypto.subtle) throw new Error("هذا المتصفح لا يدعم التشفير الآمن المطلوب للحسابات.");
    const material = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(password),
        "PBKDF2",
        false,
        ["deriveBits"]
    );
    const bits = await crypto.subtle.deriveBits({
        name: "PBKDF2",
        salt,
        iterations: 120000,
        hash: "SHA-256"
    }, material, 256);
    return Array.from(new Uint8Array(bits), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function localCreateFirebaseAccount(data) {
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(data.codename)) {
        throw new Error("الاسم يجب أن يكون من 3 إلى 32 حرفاً أو رقماً إنجليزياً.");
    }
    if (data.password.length < 8 || data.password.length > 128) {
        throw new Error("كلمة المرور يجب أن تكون بين 8 و128 حرفاً.");
    }
    if (data.password !== data.confirm) throw new Error("كلمتا المرور غير متطابقتين.");

    const state = localReadState();
    const normalized = data.codename.trim().toLowerCase();
    const key = localUserKey(normalized);
    if (state.usernames[key]) throw new Error("الاسم المستعار محجوز على هذا المتصفح.");
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const uid = localCreateId("user");
    const user = {
        uid,
        codename: normalized,
        normalizedCodename: normalized,
        country: data.country || "🌐",
        avatar: data.avatar || "",
        level: 1,
        salt: Array.from(salt),
        passwordHash: await localPasswordHash(data.password, salt),
        createdAt: Date.now()
    };
    state.users[uid] = user;
    state.usernames[key] = uid;
    state.friends[uid] = {};
    state.archives[uid] = {};
    localWriteState(state);
    localStorage.setItem(LOCAL_SESSION_KEY, uid);
    return localPublicProfile(user);
}

async function localLoginFirebaseAccount(data) {
    const normalized = data.codename.trim().toLowerCase();
    const state = localReadState();
    const uid = state.usernames[localUserKey(normalized)];
    const user = uid && state.users[uid];
    if (!user || typeof data.password !== "string") {
        throw new Error("اسم المستخدم أو كلمة المرور غير صحيحة.");
    }
    const actualHash = await localPasswordHash(data.password, new Uint8Array(user.salt));
    if (actualHash !== user.passwordHash) throw new Error("اسم المستخدم أو كلمة المرور غير صحيحة.");
    localStorage.setItem(LOCAL_SESSION_KEY, uid);
    return localPublicProfile(user);
}

function loadLocalSession() {
    let uid;
    try {
        uid = localStorage.getItem(LOCAL_SESSION_KEY);
    } catch (error) {
        throw new Error("المتصفح منع الوصول إلى التخزين المحلي.");
    }
    if (!uid) return null;
    const state = localReadState();
    const user = state.users[uid];
    return user ? localPublicProfile(user) : null;
}

function localLogoutFirebaseAccount() {
    try {
        localStorage.removeItem(LOCAL_SESSION_KEY);
    } catch (error) {
        throw new Error(`تعذر إنهاء الجلسة المحلية: ${error.message}`);
    }
}

function localLoadFirebaseProfile(uid) {
    const user = localReadState().users[uid];
    if (!user) throw new Error("لم يتم العثور على الملف الشخصي.");
    return localPublicProfile(user);
}

function localGetRelationship(state, uid) {
    if (state.friends[currentUser.uid] && state.friends[currentUser.uid][uid]) return "friend";
    const outgoing = state.requests[`${currentUser.uid}__${uid}`];
    if (outgoing && outgoing.status === "pending") return "outgoing";
    const incoming = state.requests[`${uid}__${currentUser.uid}`];
    if (incoming && incoming.status === "pending") return "incoming";
    return "none";
}

function localSearchDirectory(query, type) {
    const state = localReadState();
    const normalized = query.trim().toLowerCase();
    if (normalized.length < 2 || normalized.length > 40) {
        throw new Error("اكتب حرفين على الأقل وبحد أقصى 40 حرفاً.");
    }
    if (type === "people") {
        return Object.values(state.users)
            .filter(user => user.uid !== currentUser.uid &&
                user.normalizedCodename.includes(normalized))
            .slice(0, 20)
            .map(user => ({ ...localPublicProfile(user), relationship: localGetRelationship(state, user.uid) }));
    }
    return Object.values(state.groups)
        .filter(group => group.normalizedName.includes(normalized))
        .slice(0, 20)
        .map(group => ({
            ...group,
            members: Object.keys(group.members).length,
            is_member: Boolean(group.members[currentUser.uid])
        }));
}

function localSendFriendRequest(uid) {
    const state = localReadState();
    if (!state.users[uid]) throw new Error("لم يتم العثور على هذا المستخدم.");
    if (localGetRelationship(state, uid) === "friend") throw new Error("هذا الشخص موجود في قائمة أصدقائك.");
    if (state.requests[`${uid}__${currentUser.uid}`]?.status === "pending") {
        throw new Error("لديك طلب وارد من هذا الشخص؛ اقبله من قائمة الطلبات.");
    }
    const id = `${currentUser.uid}__${uid}`;
    if (state.requests[id]?.status === "pending") throw new Error("تم إرسال طلب الصداقة مسبقاً.");
    state.requests[id] = {
        fromUid: currentUser.uid,
        toUid: uid,
        status: "pending",
        createdAt: Date.now()
    };
    localWriteState(state);
    localNotifyFriendRequests();
}

function localAcceptFriendRequest(fromUid) {
    const state = localReadState();
    const request = state.requests[`${fromUid}__${currentUser.uid}`];
    if (!request || request.status !== "pending") throw new Error("طلب الصداقة لم يعد متاحاً.");
    request.status = "accepted";
    state.friends[currentUser.uid][fromUid] = true;
    state.friends[fromUid][currentUser.uid] = true;
    const id = localPairId(fromUid, currentUser.uid);
    if (!state.directs[id]) {
        state.directs[id] = {
            id,
            participants: [fromUid, currentUser.uid],
            messages: [],
            createdAt: Date.now()
        };
    }
    localWriteState(state);
    localNotifyFriendRequests();
    refreshConversationList();
}

function localIncomingRequests(uid) {
    const state = localReadState();
    return Object.values(state.requests)
        .filter(request => request.toUid === uid && request.status === "pending")
        .map(request => ({
            ...request,
            id: request.fromUid,
            profile: localPublicProfile(state.users[request.fromUid])
        }));
}

function localSubscribeFriendRequests(callback) {
    const listener = { uid: currentUser.uid, callback };
    localFriendRequestListeners.push(listener);
    callback(localIncomingRequests(currentUser.uid));
    return () => {
        localFriendRequestListeners = localFriendRequestListeners.filter(item => item !== listener);
    };
}

function localNotifyFriendRequests() {
    localFriendRequestListeners.forEach(listener => {
        if (listener.uid === currentUser.uid) listener.callback(localIncomingRequests(listener.uid));
    });
}

function localFindUserByCodename(codename) {
    const state = localReadState();
    const uid = state.usernames[localUserKey(codename)];
    if (!uid) throw new Error("لم يتم العثور على هذا المستخدم.");
    return localPublicProfile(state.users[uid]);
}

function localOpenDirectWith(uid) {
    const state = localReadState();
    if (!state.friends[currentUser.uid]?.[uid]) {
        throw new Error("يجب إرسال طلب صداقة وقبوله قبل بدء المحادثة.");
    }
    const id = localPairId(currentUser.uid, uid);
    const profile = state.users[uid];
    if (!state.directs[id]) {
        state.directs[id] = { id, participants: [currentUser.uid, uid], messages: [], createdAt: Date.now() };
    }
    delete (state.archives[currentUser.uid] || {})[`direct_${id}`];
    localWriteState(state);
    return { type: "direct", id, title: `محادثة مع: ${profile.codename}`, otherUid: uid };
}

function localCreateGroup(name, avatar) {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 50) throw new Error("اسم المجموعة مطلوب وبحد أقصى 50 حرفاً.");
    const state = localReadState();
    const normalized = trimmed.toLowerCase();
    if (Object.values(state.groups).some(group => group.normalizedName === normalized)) {
        throw new Error("اسم المجموعة محجوز.");
    }
    const id = localCreateId("group");
    const group = {
        id,
        name: trimmed,
        normalizedName: normalized,
        ownerUid: currentUser.uid,
        owner: currentUser.codename,
        avatar: avatar || "",
        members: {
            [currentUser.uid]: {
                uid: currentUser.uid,
                codename: currentUser.codename,
                role: "owner"
            }
        },
        messages: [],
        createdAt: Date.now()
    };
    state.groups[id] = group;
    localWriteState(state);
    return group;
}

function localJoinGroup(name) {
    const normalized = name.trim().toLowerCase();
    const state = localReadState();
    const group = Object.values(state.groups).find(item => item.normalizedName === normalized);
    if (!group) throw new Error("المجموعة غير موجودة.");
    if (!group.members[currentUser.uid]) {
        group.members[currentUser.uid] = {
            uid: currentUser.uid,
            codename: currentUser.codename,
            role: group.ownerUid === currentUser.uid ? "owner" : "member"
        };
    }
    delete (state.archives[currentUser.uid] || {})[`group_${group.id}`];
    localWriteState(state);
    localNotifyGroup(group.id);
    return group;
}

function localChangeGroupMember(action, groupId, targetCodename) {
    const state = localReadState();
    const group = state.groups[groupId];
    if (!group || group.ownerUid !== currentUser.uid) {
        throw new Error("مالك المجموعة فقط يستطيع إدارة الأعضاء.");
    }
    const target = Object.values(state.users).find(user =>
        user.normalizedCodename === targetCodename.trim().toLowerCase()
    );
    const member = target && group.members[target.uid];
    if (!member || member.role === "owner") throw new Error("العضو غير موجود أو لا يمكن تغيير صلاحياته.");
    if (action === "promote") {
        const moderators = Object.values(group.members).filter(item => item.role === "mod").length;
        if (moderators >= 3 && member.role !== "mod") throw new Error("الحد الأقصى 3 مشرفين.");
        member.role = "mod";
    } else {
        delete group.members[target.uid];
    }
    localWriteState(state);
    localNotifyGroup(groupId);
}

function localLoadChannels() {
    const state = localReadState();
    const archives = state.archives[currentUser.uid] || {};
    const active = [];
    Object.values(state.directs).forEach(direct => {
        if (!direct.participants.includes(currentUser.uid) || archives[`direct_${direct.id}`]) return;
        const otherUid = direct.participants.find(uid => uid !== currentUser.uid);
        const other = state.users[otherUid];
        if (other) active.push({
            type: "direct",
            id: direct.id,
            otherUid,
            title: `محادثة مع: ${other.codename}`
        });
    });
    Object.values(state.groups).forEach(group => {
        const member = group.members[currentUser.uid];
        if (!member || archives[`group_${group.id}`]) return;
        active.push({
            type: "group",
            id: group.id,
            title: group.name,
            avatar: group.avatar,
            role: member.role
        });
    });
    return {
        active,
        archived: Object.entries(archives).map(([archiveId, archive]) => ({ ...archive, archiveId }))
    };
}

function localArchiveChannel(channel) {
    const state = localReadState();
    if (!state.archives[currentUser.uid]) state.archives[currentUser.uid] = {};
    if (channel.type === "group") {
        const group = state.groups[channel.id];
        if (!group || !group.members[currentUser.uid]) throw new Error("لم تعد عضواً في المجموعة.");
        delete group.members[currentUser.uid];
    }
    state.archives[currentUser.uid][`${channel.type}_${channel.id}`] = {
        type: channel.type,
        id: channel.id,
        title: channel.title,
        otherUid: channel.otherUid || ""
    };
    localWriteState(state);
    if (channel.type === "group") localNotifyGroup(channel.id);
}

function localRestoreChannel(archive) {
    if (archive.type === "group") {
        localJoinGroup(archive.title);
    } else {
        const state = localReadState();
        delete (state.archives[currentUser.uid] || {})[`direct_${archive.id}`];
        localWriteState(state);
    }
}

function localChannelKey(channel) {
    return `${channel.type}_${channel.id}`;
}

function localSubscribeMessages(channel, onMessages, onError) {
    const key = localChannelKey(channel);
    if (!localMessageListeners.has(key)) localMessageListeners.set(key, new Set());
    const listener = onMessages;
    localMessageListeners.get(key).add(listener);
    try {
        const state = localReadState();
        const record = channel.type === "group" ? state.groups[channel.id] : state.directs[channel.id];
        if (!record) throw new Error("المحادثة غير موجودة.");
        onMessages(record.messages || []);
    } catch (error) {
        onError(error);
    }
    return () => localMessageListeners.get(key)?.delete(listener);
}

function localSendMessage(channel, ciphertext) {
    const state = localReadState();
    const record = channel.type === "group" ? state.groups[channel.id] : state.directs[channel.id];
    if (!record) throw new Error("المحادثة غير موجودة.");
    if (channel.type === "group" && !record.members[currentUser.uid]) {
        throw new Error("لم تعد عضواً في هذه المجموعة.");
    }
    if (channel.type === "direct" &&
        (!record.participants.includes(currentUser.uid) ||
            !state.friends[currentUser.uid]?.[record.participants.find(uid => uid !== currentUser.uid)])) {
        throw new Error("لا تملك صلاحية هذه المحادثة.");
    }
    record.messages = record.messages || [];
    record.messages.push({
        id: localCreateId("message"),
        senderUid: currentUser.uid,
        sender: currentUser.codename,
        country: currentUser.country || "🌐",
        level: currentUser.level || 1,
        ciphertext,
        createdAt: Date.now()
    });
    localWriteState(state);
    const listeners = localMessageListeners.get(localChannelKey(channel));
    if (listeners) listeners.forEach(callback => callback(record.messages));
}

function localSubscribeGroupMembers(groupId, callback, onError) {
    if (!localRosterListeners.has(groupId)) localRosterListeners.set(groupId, new Set());
    localRosterListeners.get(groupId).add(callback);
    try {
        localNotifyGroup(groupId, callback);
    } catch (error) {
        onError(error);
    }
    return () => localRosterListeners.get(groupId)?.delete(callback);
}

function localNotifyGroup(groupId, onlyCallback) {
    const state = localReadState();
    const group = state.groups[groupId];
    if (!group) return;
    const members = Object.values(group.members);
    if (onlyCallback) {
        onlyCallback(members);
        return;
    }
    const listeners = localRosterListeners.get(groupId);
    if (listeners) listeners.forEach(callback => callback(members));
}

function localLeaderboard() {
    return Object.values(localReadState().users)
        .map(localPublicProfile)
        .sort((first, second) => second.level - first.level || first.codename.localeCompare(second.codename))
        .slice(0, 20);
}

function localAdvanceUserLevel(nextLevel) {
    const state = localReadState();
    const user = state.users[currentUser.uid];
    if (!user) throw new Error("تعذر العثور على حسابك لحفظ التقدم.");
    const currentLevel = Number(user.level) || 1;
    if (!Number.isInteger(nextLevel) || nextLevel !== currentLevel + 1 ||
        nextLevel > 1000) {
        throw new Error("تقدم المستوى غير صالح؛ حدّث الصفحة وحاول مجدداً.");
    }
    user.level = nextLevel;
    localWriteState(state);
    return nextLevel;
}
