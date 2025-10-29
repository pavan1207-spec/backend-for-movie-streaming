import dotenv from "dotenv";
import express from "express";
import cors from "cors";
import fetch from "node-fetch";
import jwt from "jsonwebtoken";
import admin from "firebase-admin";
import fs from "fs";
import bcrypt from "bcryptjs";

dotenv.config();


// ---------- FIRESTORE INITIALIZATION ----------
const serviceAccount = JSON.parse(
  fs.readFileSync("./movie-streaming-full-stack-626b3b1c58db.json", "utf-8") // your downloaded key file
);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db = admin.firestore();

// ---------- EXPRESS APP SETUP ----------
const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 5000;
const TMDB_KEY = process.env.TMDB_KEY;
const JWT_SECRET = process.env.JWT_SECRET || "supersecret";

// ---------- AUTH ROUTES ----------
app.post("/api/auth/signup", async (req, res) => {
  const { name, phone, email, password, confirmPassword } = req.body;
  
  // Validation
  if (!name || !phone || !email || !password || !confirmPassword) {
    return res.json({ success: false, message: "All fields are required" });
  }

  if (password !== confirmPassword) {
    return res.json({ success: false, message: "Passwords do not match" });
  }

  if (password.length < 6) {
    return res.json({ success: false, message: "Password must be at least 6 characters long" });
  }

  // Check if user already exists
  const usersRef = db.collection("users");
  const q = await usersRef.where("email", "==", email).get();
  if (!q.empty) {
    return res.json({ success: false, message: "User with this email already exists" });
  }

  try {
    // Hash the password
    const hashedPassword = await bcrypt.hash(password, 12);

    const newUser = {
      name,
      phone,
      email,
      password: hashedPassword, // Store hashed password
      bucketlist: [],
      createdAt: new Date(),
    };

    const docRef = await usersRef.add(newUser);
    return res.json({ 
      success: true, 
      message: "User created successfully", 
      userId: docRef.id 
    });
  } catch (error) {
    console.error("Signup error:", error);
    return res.json({ success: false, message: "Failed to create user" });
  }
});

app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password)
    return res.json({ success: false, message: "Email and password are required" });

  try {
    const usersRef = db.collection("users");
    const q = await usersRef.where("email", "==", email).get();

    if (q.empty) {
      return res.json({ success: false, message: "Invalid credentials" });
    }

    const doc = q.docs[0];
    const userData = doc.data();
    
    // Compare password using bcrypt
    const isPasswordValid = await bcrypt.compare(password, userData.password);
    
    if (!isPasswordValid) {
      return res.json({ success: false, message: "Invalid credentials" });
    }

    const user = { 
      id: doc.id, 
      name: userData.name,
      email: userData.email,
      phone: userData.phone
    };

    const token = jwt.sign({ uid: doc.id, email: user.email }, JWT_SECRET, {
      expiresIn: "7d",
    });
    
    return res.json({ success: true, token, user });
  } catch (error) {
    console.error("Login error:", error);
    return res.json({ success: false, message: "Login failed" });
  }
});

app.post("/api/auth/logout", authMiddleware, async (req, res) => {
  // For JWT tokens, logout is typically handled client-side by removing the token
  // But we can add server-side logic here if needed (like token blacklisting)
  return res.json({ success: true, message: "Logged out successfully" });
});

// ---------- AUTH MIDDLEWARE ----------
function authMiddleware(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth) return res.status(401).json({ message: "No token" });
  const token = auth.split(" ")[1];
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    next();
  } catch (e) {
    return res.status(401).json({ message: "Invalid token" });
  }
}

// ---------- TMDB PROXY ROUTE ----------
app.get("/api/tmdb/:category", async (req, res) => {
  const category = req.params.category; // now_playing, popular, top_rated, upcoming
  try {
    let combined = { results: [] };
    for (let page = 1; page <= 5; page++) {
      const url = `https://api.themoviedb.org/3/movie/${category}?language=en-US&page=${page}&api_key=${TMDB_KEY}`;
      const r = await fetch(url);
      const j = await r.json();
      if (j.results && Array.isArray(j.results)) {
        combined.results.push(...j.results);
      }
    }
    return res.json(combined);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: "TMDB fetch failed" });
  }
});

// ---------- BUCKETLIST ROUTES ----------
app.post("/api/bucketlist", authMiddleware, async (req, res) => {
  const movie = req.body.movie;
  if (!movie) return res.status(400).json({ message: "No movie" });

  const usersRef = db.collection("users").doc(req.user.uid);
  const doc = await usersRef.get();
  if (!doc.exists) return res.status(404).json({ message: "User not found" });

  const data = doc.data();
  const bucket = data.bucketlist || [];
  const exists = bucket.find((m) => m.id === movie.id);
  if (exists) return res.json({ message: "Already in bucketlist" });

  bucket.push({
    id: movie.id,
    title: movie.title,
    poster_path: movie.poster_path,
    vote_average: movie.vote_average,
    addedAt: new Date(),
  });

  await usersRef.update({ bucketlist: bucket });
  res.json({ message: "Added", bucketlist: bucket });
});

app.get("/api/bucketlist", authMiddleware, async (req, res) => {
  const doc = await db.collection("users").doc(req.user.uid).get();
  if (!doc.exists) return res.status(404).json({ message: "User not found" });
  const bucket = doc.data().bucketlist || [];
  res.json({ bucketlist: bucket });
});

app.delete("/api/bucketlist/:movieId", authMiddleware, async (req, res) => {
  const movieId = parseInt(req.params.movieId);
  if (!movieId) return res.status(400).json({ message: "Invalid movie ID" });

  const usersRef = db.collection("users").doc(req.user.uid);
  const doc = await usersRef.get();
  if (!doc.exists) return res.status(404).json({ message: "User not found" });

  const data = doc.data();
  const bucket = data.bucketlist || [];
  const updatedBucket = bucket.filter((m) => m.id !== movieId);

  if (bucket.length === updatedBucket.length) {
    return res.status(404).json({ message: "Movie not found in bucketlist" });
  }

  await usersRef.update({ bucketlist: updatedBucket });
  res.json({ message: "Movie removed from bucketlist", bucketlist: updatedBucket });
});

// ---------- START SERVER ----------
app.listen(PORT, () => {
  console.log(`✅ Server is running on port ${PORT}`);
});
