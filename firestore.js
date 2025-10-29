const admin = require("firebase-admin");

function initFirestore(){
  if(!admin.apps.length){
    // GOOGLE_APPLICATION_CREDENTIALS env should point to service account json path
    const serviceAccount = process.env.GOOGLE_APPLICATION_CREDENTIALS || null;
    if(serviceAccount){
      // If path provided, admin will auto-load based on env variable. Otherwise expect default credentials.
    }
    admin.initializeApp({
      credential: admin.credential.applicationDefault()
    });
  }
  const db = admin.firestore();
  return { admin, db };
}

module.exports = initFirestore;
