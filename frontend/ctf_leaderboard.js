async function loadLeaderboard() {
    const container = document.getElementById("leaderboard-list");
    container.replaceChildren();
    try {
        const users = localMode
            ? localLeaderboard()
            : (await db.collection("users").orderBy("level", "desc").limit(20).get())
                .docs.map(doc => doc.data());
        users.forEach((user, index) => {
            const row = document.createElement("div");
            row.className = "lb-row";
            const identity = document.createElement("div");
            identity.className = "lb-user";
            const rank = document.createElement("strong");
            rank.textContent = index === 0 ? "🥇" : index === 1 ? "🥈" : index === 2 ? "🥉" : `#${index + 1}`;
            identity.appendChild(rank);
            if (user.avatar && user.avatar.startsWith("data:image/")) {
                const avatar = document.createElement("img");
                avatar.src = user.avatar;
                avatar.alt = "";
                identity.appendChild(avatar);
            }
            const name = document.createElement("span");
            name.textContent = `${user.country || "🌐"} ${user.codename}`;
            identity.appendChild(name);
            const level = document.createElement("span");
            level.className = "lb-lvl";
            level.textContent = `LVL ${user.level || 1}`;
            row.append(identity, level);
            container.appendChild(row);
        });
    } catch (error) {
        container.textContent = error.message;
    }
}
