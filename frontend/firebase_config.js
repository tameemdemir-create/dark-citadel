const firebaseConfig = {
    apiKey: "YOUR_FIREBASE_API_KEY",
    authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
    projectId: "YOUR_PROJECT_ID",
    appId: "YOUR_FIREBASE_APP_ID"
};

let firebaseReady = false;
let localMode = window.location.protocol === "file:";
let fbAuth = null;
let db = null;

const firebaseConfigValues = [
    firebaseConfig.apiKey,
    firebaseConfig.authDomain,
    firebaseConfig.projectId,
    firebaseConfig.appId
];
const firebaseConfigIsSet = firebaseConfigValues.every(value =>
    typeof value === "string" && value.length > 0 && !value.startsWith("YOUR_")
);

localMode = localMode || !firebaseConfigIsSet;

if (!localMode && firebaseConfigIsSet) {
    try {
        firebase.initializeApp(firebaseConfig);
        fbAuth = firebase.auth();
        db = firebase.firestore();
        firebaseReady = true;
    } catch (error) {
        console.error("Firebase initialization failed:", error);
    }
}
