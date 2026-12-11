let firebaseSubscriptions = [];

function firebaseError(error) {
    const messages = {
        "auth/email-already-in-use": "هذا الاسم مستخدم بالفعل.",
        "auth/invalid-email": "اسم المستخدم غير صالح.",
        "auth/invalid-credential": "اسم المستخدم أو كلمة المرور غير صحيحة.",
        "auth/invalid-login-credentials": "اسم المستخدم أو كلمة المرور غير صحيحة.",
        "auth/weak-password": "كلمة المرور يجب أن تكون 8 أحرف على الأقل.",
        "auth/too-many-requests": "محاولات كثيرة؛ حاول لاحقاً.",
        "permission-denied": "ليس لديك صلاحية لهذا الإجراء.",
        "unavailable": "تعذر الاتصال بـ Firebase. تحقق من الإنترنت وحاول مجدداً."
    };
    return new Error(messages[error.code] || error.message || "تعذر تنفيذ الطلب.");
}

function normalizedCodename(value) {
    return value.trim().toLowerCase();
}

function accountEmail(codename) {
    return `${normalizedCodename(codename)}@accounts.darkcitadel.invalid`;
}

function encodedKey(values) {
    const bytes = new TextEncoder().encode(JSON.stringify(values));
    let binary = "";
    bytes.forEach(byte => { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function friendshipId(firstUid, secondUid) {
    return encodedKey([firstUid, secondUid].sort());
}

function archiveId(channel) {
    return `${channel.type}_${channel.id}`;
}

function stopFirebaseSubscriptions() {
    firebaseSubscriptions.forEach(unsubscribe => unsubscribe());
    firebaseSubscriptions = [];
}

async function createFirebaseAccount(data) {
    if (localMode) return localCreateFirebaseAccount(data);
    if (!firebaseReady) throw new Error("إعداد Firebase غير مكتمل.");
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(data.codename)) {
        throw new Error("الاسم يجب أن يكون من 3 إلى 32 حرفاً أو رقماً إنجليزياً.");
    }
    if (data.password.length < 8 || data.password.length > 128) {
        throw new Error("كلمة المرور يجب أن تكون بين 8 و128 حرفاً.");
    }
    if (data.password !== data.confirm) throw new Error("كلمتا المرور غير متطابقتين.");

    let credential;
    try {
        credential = await fbAuth.createUserWithEmailAndPassword(accountEmail(data.codename), data.password);
        const uid = credential.user.uid;
        const normalized = normalizedCodename(data.codename);
        const usernameRef = db.collection("usernames").doc(normalized);
        const userRef = db.collection("users").doc(uid);
        const profile = {
            codename: normalized,
            normalizedCodename: normalized,
            country: data.country || "🌐",
            avatar: data.avatar || "",
            level: 1,
            createdAt: firebase.firestore.FieldValue.serverTimestamp()
        };
        await db.runTransaction(async transaction => {
            const existing = await transaction.get(usernameRef);
            if (existing.exists) throw new Error("الاسم المستعار محجوز.");
            transaction.set(usernameRef, {
                uid,
                codename: normalized,
                normalizedCodename: normalized
            });
            transaction.set(userRef, profile);
        });
        return { ...profile, uid };
    } catch (error) {
        if (credential && credential.user) {
            try {
                await credential.user.delete();
            } catch (cleanupError) {
                console.error("Could not remove incomplete Firebase account:", cleanupError);
            }
        }
        throw firebaseError(error);
    }
}

async function loginFirebaseAccount(data) {
    if (localMode) return localLoginFirebaseAccount(data);
    if (!firebaseReady) throw new Error("إعداد Firebase غير مكتمل.");
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(data.codename)) {
        throw new Error("أدخل اسماً مستعاراً صالحاً.");
    }
    try {
        const credential = await fbAuth.signInWithEmailAndPassword(
            accountEmail(data.codename),
            data.password
        );
        return await loadFirebaseProfile(credential.user.uid);
    } catch (error) {
        throw firebaseError(error);
    }
}

async function logoutFirebaseAccount() {
    if (localMode) return localLogoutFirebaseAccount();
    try {
        await fbAuth.signOut();
    } catch (error) {
        throw firebaseError(error);
    }
}

async function loadFirebaseProfile(uid) {
    if (localMode) return localLoadFirebaseProfile(uid);
    const snapshot = await db.collection("users").doc(uid).get();
    if (!snapshot.exists) throw new Error("لم يتم العثور على الملف الشخصي لهذا الحساب.");
    return { ...snapshot.data(), uid };
}

async function searchFirebaseDirectory(query, type) {
    if (localMode) return localSearchDirectory(query, type);
    const normalized = query.trim().toLowerCase();
    if (normalized.length < 2 || normalized.length > 40) {
        throw new Error("اكتب حرفين على الأقل وبحد أقصى 40 حرفاً.");
    }
    const collection = type === "people" ? "users" : "groups";
    const field = type === "people" ? "normalizedCodename" : "normalizedName";
    const snapshot = await db.collection(collection)
        .orderBy(field)
        .startAt(normalized)
        .endAt(`${normalized}\uf8ff`)
        .limit(20)
        .get();
    const results = [];
    for (const doc of snapshot.docs) {
        if (type === "people") {
            if (doc.id === currentUser.uid) continue;
            const relationship = await getPersonRelationship(doc.id);
            results.push({ ...doc.data(), uid: doc.id, relationship });
        } else {
            const membership = await db.collection("groups").doc(doc.id)
                .collection("members").doc(currentUser.uid).get();
            results.push({
                ...doc.data(),
                id: doc.id,
                members: "—",
                is_member: membership.exists
            });
        }
    }
    return results;
}

async function getPersonRelationship(uid) {
    if (localMode) return localGetRelationship(localReadState(), uid);
    const friend = await db.collection("users").doc(currentUser.uid).collection("friends").doc(uid).get();
    if (friend.exists) return "friend";
    const outgoing = await db.collection("users").doc(uid).collection("friendRequests")
        .doc(currentUser.uid).get();
    if (outgoing.exists && outgoing.data().status === "pending") return "outgoing";
    const incoming = await db.collection("users").doc(currentUser.uid).collection("friendRequests")
        .doc(uid).get();
    if (incoming.exists && incoming.data().status === "pending") return "incoming";
    return "none";
}

async function sendFriendRequest(uid) {
    if (localMode) return localSendFriendRequest(uid);
    const outgoingRef = db.collection("users").doc(uid).collection("friendRequests")
        .doc(currentUser.uid);
    const incomingRef = db.collection("users").doc(currentUser.uid).collection("friendRequests")
        .doc(uid);
    const friendshipRef = db.collection("users").doc(currentUser.uid).collection("friends").doc(uid);
    const targetProfileRef = db.collection("users").doc(uid);
    try {
        await db.runTransaction(async transaction => {
            const [outgoing, incoming, friendship, targetProfile] = await Promise.all([
                transaction.get(outgoingRef),
                transaction.get(incomingRef),
                transaction.get(friendshipRef),
                transaction.get(targetProfileRef)
            ]);
            if (!targetProfile.exists) throw new Error("لم يتم العثور على هذا المستخدم.");
            if (friendship.exists) throw new Error("هذا الشخص موجود في قائمة أصدقائك.");
            if (incoming.exists && incoming.data().status === "pending") {
                throw new Error("لديك طلب وارد من هذا الشخص؛ اقبله من قائمة الطلبات.");
            }
            if (outgoing.exists && outgoing.data().status === "pending") {
                throw new Error("تم إرسال طلب الصداقة مسبقاً.");
            }
            transaction.set(outgoingRef, {
                fromUid: currentUser.uid,
                toUid: uid,
                fromCodename: currentUser.codename,
                toCodename: targetProfile.data().codename,
                status: "pending",
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
        });
    } catch (error) {
        throw firebaseError(error);
    }
}

async function acceptFriendRequest(id) {
    if (localMode) return localAcceptFriendRequest(id);
    const requestRef = db.collection("users").doc(currentUser.uid)
        .collection("friendRequests").doc(id);
    try {
        await db.runTransaction(async transaction => {
            const request = await transaction.get(requestRef);
            if (!request.exists || request.data().toUid !== currentUser.uid ||
                request.data().status !== "pending") {
                throw new Error("طلب الصداقة لم يعد متاحاً.");
            }
            const data = request.data();
            const senderFriendRef = db.collection("users").doc(data.fromUid)
                .collection("friends").doc(data.toUid);
            const recipientFriendRef = db.collection("users").doc(data.toUid)
                .collection("friends").doc(data.fromUid);
            const directRef = db.collection("directs").doc(friendshipId(data.fromUid, data.toUid));
            transaction.update(requestRef, { status: "accepted" });
            transaction.set(senderFriendRef, {
                uid: data.toUid,
                codename: data.toCodename,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            transaction.set(recipientFriendRef, {
                uid: data.fromUid,
                codename: data.fromCodename,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            transaction.set(directRef, {
                participants: [data.fromUid, data.toUid],
                createdAt: firebase.firestore.FieldValue.serverTimestamp(),
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
        });
        await refreshConversationList();
    } catch (error) {
        throw firebaseError(error);
    }
}

function subscribeFriendRequests(callback) {
    if (localMode) return localSubscribeFriendRequests(callback);
    return db.collection("users").doc(currentUser.uid).collection("friendRequests")
        .where("status", "==", "pending")
        .onSnapshot(async snapshot => {
            try {
                const requests = await Promise.all(snapshot.docs.map(async doc => {
                    const data = doc.data();
                    const profile = await loadFirebaseProfile(data.fromUid);
                    return { ...data, id: doc.id, profile };
                }));
                callback(requests);
            } catch (error) {
                document.getElementById("chat-status").textContent = error.message;
            }
        }, error => {
            document.getElementById("chat-status").textContent = firebaseError(error).message;
        });
}

async function findUserByCodename(codename) {
    if (localMode) return localFindUserByCodename(codename);
    const normalized = normalizedCodename(codename);
    const username = await db.collection("usernames").doc(normalized).get();
    if (!username.exists) throw new Error("لم يتم العثور على هذا المستخدم.");
    return loadFirebaseProfile(username.data().uid);
}

async function openDirectWith(uid) {
    if (localMode) return localOpenDirectWith(uid);
    const id = friendshipId(currentUser.uid, uid);
    const archiveRef = db.collection("users").doc(currentUser.uid)
        .collection("archives").doc(`direct_${id}`);
    const [friendship, profile, archived] = await Promise.all([
        db.collection("users").doc(currentUser.uid).collection("friends").doc(uid).get(),
        loadFirebaseProfile(uid),
        archiveRef.get()
    ]);
    if (!friendship.exists) throw new Error("يجب إرسال طلب صداقة وقبوله قبل بدء المحادثة.");
    const directRef = db.collection("directs").doc(id);
    const direct = await directRef.get();
    if (!direct.exists) {
        await directRef.set({
            participants: [currentUser.uid, uid].sort(),
            createdAt: firebase.firestore.FieldValue.serverTimestamp(),
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
    }
    if (archived.exists) await archiveRef.delete();
    return { type: "direct", id, title: `محادثة مع: ${profile.codename}`, otherUid: uid };
}

async function createFirebaseGroup(name, avatar) {
    if (localMode) return localCreateGroup(name, avatar);
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 50) throw new Error("اسم المجموعة مطلوب وبحد أقصى 50 حرفاً.");
    const normalized = trimmed.toLowerCase();
    const nameRef = db.collection("groupNames").doc(encodedKey([normalized]));
    const groupRef = db.collection("groups").doc();
    const memberRef = groupRef.collection("members").doc(currentUser.uid);
    const userMembershipRef = db.collection("users").doc(currentUser.uid)
        .collection("memberships").doc(groupRef.id);
    const group = {
        name: trimmed,
        normalizedName: normalized,
        ownerUid: currentUser.uid,
        owner: currentUser.codename,
        avatar: avatar || "",
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    try {
        await db.runTransaction(async transaction => {
            const existing = await transaction.get(nameRef);
            if (existing.exists) throw new Error("اسم المجموعة محجوز.");
            transaction.set(nameRef, { groupId: groupRef.id, name: trimmed });
            transaction.set(groupRef, group);
            transaction.set(memberRef, {
                uid: currentUser.uid,
                codename: currentUser.codename,
                role: "owner",
                joinedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            transaction.set(userMembershipRef, {
                groupId: groupRef.id,
                name: trimmed,
                avatar: avatar || "",
                role: "owner"
            });
        });
        return { ...group, id: groupRef.id };
    } catch (error) {
        throw firebaseError(error);
    }
}

async function joinFirebaseGroup(name) {
    if (localMode) return localJoinGroup(name);
    const normalized = name.trim().toLowerCase();
    const nameSnapshot = await db.collection("groupNames").doc(encodedKey([normalized])).get();
    if (!nameSnapshot.exists) throw new Error("المجموعة غير موجودة.");
    const groupRef = db.collection("groups").doc(nameSnapshot.data().groupId);
    const memberRef = groupRef.collection("members").doc(currentUser.uid);
    const userMembershipRef = db.collection("users").doc(currentUser.uid)
        .collection("memberships").doc(groupRef.id);
    try {
        let groupData;
        await db.runTransaction(async transaction => {
            const [group, member] = await Promise.all([
                transaction.get(groupRef),
                transaction.get(memberRef)
            ]);
            if (!group.exists) throw new Error("المجموعة لم تعد موجودة.");
            groupData = group.data();
            if (!member.exists) {
                transaction.set(memberRef, {
                    uid: currentUser.uid,
                    codename: currentUser.codename,
                    role: "member",
                    joinedAt: firebase.firestore.FieldValue.serverTimestamp()
                });
            }
            transaction.set(userMembershipRef, {
                groupId: groupRef.id,
                name: groupData.name,
                avatar: groupData.avatar || "",
                role: member.exists
                    ? member.data().role
                    : groupData.ownerUid === currentUser.uid ? "owner" : "member"
            });
            transaction.delete(db.collection("users").doc(currentUser.uid)
                .collection("archives").doc(`group_${groupRef.id}`));
        });
        return { ...groupData, id: groupRef.id };
    } catch (error) {
        throw firebaseError(error);
    }
}

async function changeFirebaseGroupMember(action, groupId, targetCodename) {
    if (localMode) return localChangeGroupMember(action, groupId, targetCodename);
    const target = await findUserByCodename(targetCodename);
    const groupRef = db.collection("groups").doc(groupId);
    const memberRef = groupRef.collection("members").doc(target.uid);
    const indexRef = db.collection("users").doc(target.uid)
        .collection("memberships").doc(groupId);
    try {
        const [group, member] = await Promise.all([groupRef.get(), memberRef.get()]);
        if (!group.exists || !member.exists) throw new Error("العضو غير موجود في المجموعة.");
        if (group.data().ownerUid !== currentUser.uid) {
            throw new Error("مالك المجموعة فقط يستطيع إدارة الأعضاء.");
        }
        if (member.data().role === "owner") throw new Error("لا يمكن تغيير صلاحيات مالك المجموعة.");
        if (action === "promote") {
            const mods = await groupRef.collection("members").where("role", "==", "mod").get();
            if (mods.size >= 3 && member.data().role !== "mod") {
                throw new Error("الحد الأقصى 3 مشرفين.");
            }
            const batch = db.batch();
            batch.update(memberRef, { role: "mod" });
            batch.update(indexRef, { role: "mod" });
            await batch.commit();
        } else {
            const batch = db.batch();
            batch.delete(memberRef);
            batch.delete(indexRef);
            await batch.commit();
        }
    } catch (error) {
        throw firebaseError(error);
    }
}

async function loadFirebaseChannels() {
    if (localMode) return localLoadChannels();
    if (!currentUser) return { active: [], archived: [] };
    const userRef = db.collection("users").doc(currentUser.uid);
    const [directs, memberships, archives] = await Promise.all([
        db.collection("directs").where("participants", "array-contains", currentUser.uid).get(),
        userRef.collection("memberships").get(),
        userRef.collection("archives").get()
    ]);
    const archivedById = new Map(archives.docs.map(doc => [doc.id, doc.data()]));
    const active = [];
    for (const doc of directs.docs) {
        const id = `direct_${doc.id}`;
        if (archivedById.has(id)) continue;
        const otherUid = doc.data().participants.find(uid => uid !== currentUser.uid);
        const profile = await loadFirebaseProfile(otherUid);
        active.push({
            type: "direct",
            id: doc.id,
            otherUid,
            title: `محادثة مع: ${profile.codename}`
        });
    }
    for (const doc of memberships.docs) {
        const id = `group_${doc.id}`;
        if (archivedById.has(id)) continue;
        const group = await db.collection("groups").doc(doc.id).get();
        if (group.exists) {
            active.push({
                type: "group",
                id: doc.id,
                title: group.data().name,
                avatar: group.data().avatar || "",
                role: doc.data().role
            });
        }
    }
    return { active, archived: archives.docs.map(doc => ({ ...doc.data(), archiveId: doc.id })) };
}

async function archiveFirebaseChannel(channel) {
    if (localMode) return localArchiveChannel(channel);
    const userRef = db.collection("users").doc(currentUser.uid);
    const archiveRef = userRef.collection("archives").doc(archiveId(channel));
    const archive = {
        type: channel.type,
        id: channel.id,
        title: channel.title,
        otherUid: channel.otherUid || ""
    };
    try {
        if (channel.type === "group") {
            const batch = db.batch();
            batch.delete(db.collection("groups").doc(channel.id)
                .collection("members").doc(currentUser.uid));
            batch.delete(userRef.collection("memberships").doc(channel.id));
            batch.set(archiveRef, archive);
            await batch.commit();
        } else {
            await archiveRef.set(archive);
        }
    } catch (error) {
        throw firebaseError(error);
    }
}

async function restoreFirebaseChannel(archive) {
    if (localMode) return localRestoreChannel(archive);
    const archiveRef = db.collection("users").doc(currentUser.uid)
        .collection("archives").doc(archive.archiveId);
    if (archive.type === "group") {
        const group = await db.collection("groups").doc(archive.id).get();
        if (!group.exists) throw new Error("المجموعة لم تعد موجودة.");
        await joinFirebaseGroup(group.data().name);
    } else {
        await archiveRef.delete();
    }
}

function subscribeFirebaseMessages(channel, onMessages, onError) {
    if (localMode) return localSubscribeMessages(channel, onMessages, onError);
    const collection = channel.type === "group"
        ? db.collection("groups").doc(channel.id).collection("messages")
        : db.collection("directs").doc(channel.id).collection("messages");
    return collection.orderBy("createdAt", "asc").limit(100).onSnapshot(snapshot => {
        onMessages(snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id })));
    }, error => onError(firebaseError(error)));
}

async function sendFirebaseMessage(channel, ciphertext) {
    if (localMode) return localSendMessage(channel, ciphertext);
    const collection = channel.type === "group"
        ? db.collection("groups").doc(channel.id).collection("messages")
        : db.collection("directs").doc(channel.id).collection("messages");
    const message = {
        senderUid: currentUser.uid,
        sender: currentUser.codename,
        country: currentUser.country || "🌐",
        level: currentUser.level || 1,
        ciphertext,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    await collection.add(message);
}

async function advanceFirebaseUserLevel(nextLevel) {
    if (localMode) return localAdvanceUserLevel(nextLevel);
    if (!firebaseReady) throw new Error("إعداد Firebase غير مكتمل.");
    const userRef = db.collection("users").doc(currentUser.uid);
    try {
        return await db.runTransaction(async transaction => {
            const snapshot = await transaction.get(userRef);
            if (!snapshot.exists) throw new Error("تعذر العثور على حسابك لحفظ التقدم.");
            const currentLevel = Number(snapshot.data().level) || 1;
            if (!Number.isInteger(nextLevel) || nextLevel !== currentLevel + 1 ||
                nextLevel > 1000) {
                throw new Error("تقدم المستوى غير صالح؛ حدّث الصفحة وحاول مجدداً.");
            }
            transaction.update(userRef, { level: nextLevel });
            return nextLevel;
        });
    } catch (error) {
        throw firebaseError(error);
    }
}

function subscribeFirebaseGroupMembers(groupId, callback, onError) {
    if (localMode) return localSubscribeGroupMembers(groupId, callback, onError);
    return db.collection("groups").doc(groupId).collection("members").onSnapshot(snapshot => {
        callback(snapshot.docs.map(doc => ({ ...doc.data(), uid: doc.id })));
    }, error => onError(firebaseError(error)));
}

let conversationRefreshTimer = null;

function refreshConversationList() {
    if (typeof renderConversationList === "function") {
        if (conversationRefreshTimer) clearTimeout(conversationRefreshTimer);
        conversationRefreshTimer = setTimeout(() => {
            loadFirebaseChannels()
                .then(renderConversationList)
                .catch(error => {
                    document.getElementById("chat-status").textContent = error.message;
                });
        }, 100);
    }
}

function initFirebaseSession() {
    stopFirebaseSubscriptions();
    if (localMode) {
        document.getElementById("chat-status").textContent =
            "وضع محلي: كل الحسابات والمحادثات محفوظة على هذا المتصفح فقط.";
        firebaseSubscriptions.push(subscribeFriendRequests(renderFriendRequests));
        refreshConversationList();
        return;
    }
    document.getElementById("chat-status").textContent = "متصل بـ Firebase.";
    firebaseSubscriptions.push(subscribeFriendRequests(renderFriendRequests));
    firebaseSubscriptions.push(
        db.collection("directs").where("participants", "array-contains", currentUser.uid)
            .onSnapshot(refreshConversationList, error => {
                document.getElementById("chat-status").textContent = firebaseError(error).message;
            })
    );
    firebaseSubscriptions.push(
        db.collection("users").doc(currentUser.uid).collection("memberships")
            .onSnapshot(refreshConversationList, error => {
                document.getElementById("chat-status").textContent = firebaseError(error).message;
            })
    );
    firebaseSubscriptions.push(
        db.collection("users").doc(currentUser.uid).collection("archives")
            .onSnapshot(refreshConversationList, error => {
                document.getElementById("chat-status").textContent = firebaseError(error).message;
            })
    );
    refreshConversationList();
}
