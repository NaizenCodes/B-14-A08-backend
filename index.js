import express from "express";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { MongoClient, ObjectId } from "mongodb";
import cors from "cors";
import { createRemoteJWKSet, jwtVerify } from "jose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

const app = express();
const CLIENT_URL = process.env.CLIENT_URL || "CLIENT_URL";

app.use(
  cors({
    origin: CLIENT_URL,
    credentials: true,
  })
);
app.use(express.json({ limit: "10mb" }));
;

const port = process.env.PORT || 8000;

const uri =
  process.env.MONGODB_URI ||
  process.env.MONGO_URI ||
  process.env.DATABASE_URL ||
  (process.env.DB_USER && process.env.DB_PASS
    ? `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.mongodb.net/?retryWrites=true&w=majority`
    : null);

if (!uri) {
  console.error(
    "❌ ERROR: MONGODB_URI is missing! Make sure you have a file named '.env' inside C:\\Projects\\b14-a08-backend with MONGODB_URI=your_connection_string"
  );
  process.exit(1);
}

const client = new MongoClient(uri);
let groupCollection;

// Database connection
async function connectToMongoDB() {
  try {
    if (!groupCollection) {
      await client.connect();
      console.log("Successfully connected to MongoDB!");
      const db = client.db("studycircle");
      groupCollection = db.collection("groups");
    }
    return groupCollection;
  } catch (err) {
    console.error("MongoDB Connection Error:", err);
    throw err;
  }
}

// Ensure DB is connected
app.use(async (req, res, next) => {
  try {
    await connectToMongoDB();
    next();
  } catch (error) {
    res.status(500).json({ error: "Database connection failed" });
  }
});

// Cache JWKS outside the middleware
const JWKS = createRemoteJWKSet(new URL(`${CLIENT_URL}/api/auth/jwks`));

// JWT Middleware
const verifyToken = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ msg: "Unauthorized!" });
  }

  const token = authHeader.split(" ")[1];

  if (!token) {
    return res.status(401).json({ msg: "Unauthorized!" });
  }

  try {
    const { payload } = await jwtVerify(token, JWKS);
    req.user = payload;
    next();
  } catch (error) {
    console.error("JWT Error:", error.message);
    return res.status(401).json({ msg: "Invalid or expired token" });
  }
};

app.get("/", (req, res) => {
  res.send("StudyCircle API is running...");
});

// Create Group (Protected)
app.post("/groups", verifyToken, async (req, res) => {
  try {
    const data = {
      ...req.body,
      createdAt: new Date().toISOString(),
      members: req.body.members || [],
    };
    const result = await groupCollection.insertOne(data);
    res.status(201).send(result);
  } catch (err) {
    res
      .status(500)
      .json({ message: "Failed to create group", error: err.message });
  }
});

// Get All Groups (Public)
app.get("/groups", async (req, res) => {
  try {
    const groups = await groupCollection
      .find()
      .sort({ createdAt: -1 })
      .toArray();
    res.send(groups);
  } catch (err) {
    res
      .status(500)
      .json({ message: "Failed to fetch groups", error: err.message });
  }
});

// Get Single Group
app.get("/groups/:id", async (req, res) => {
  try {
    const group = await groupCollection.findOne({
      _id: new ObjectId(req.params.id),
    });
    if (!group) return res.status(404).json({ message: "Group not found" });
    res.send(group);
  } catch (err) {
    res
      .status(500)
      .json({ message: "Failed to fetch group", error: err.message });
  }
});

// My Groups (by email)
app.get("/my-groups/:email", verifyToken, async (req, res) => {
  try {
    const groups = await groupCollection
      .find({ userEmail: req.params.email })
      .sort({ createdAt: -1 })
      .toArray();
    res.send(groups);
  } catch (err) {
    res
      .status(500)
      .json({ message: "Failed to fetch groups", error: err.message });
  }
});

// Update Group
app.put("/groups/:id", verifyToken, async (req, res) => {
  try {
    const result = await groupCollection.updateOne(
      { _id: new ObjectId(req.params.id) },
      { $set: req.body }
    );
    res.send(result);
  } catch (err) {
    res
      .status(500)
      .json({ message: "Failed to update group", error: err.message });
  }
});

// Delete Group
app.delete("/groups/:id", verifyToken, async (req, res) => {
  try {
    const result = await groupCollection.deleteOne({
      _id: new ObjectId(req.params.id),
    });
    res.send(result);
  } catch (err) {
    res
      .status(500)
      .json({ message: "Failed to delete group", error: err.message });
  }
});

// Join Group
app.post("/groups/:id/join", verifyToken, async (req, res) => {
  try {
    const { email } = req.body;
    const groupId = req.params.id;

    if (!email) return res.status(400).json({ message: "Email is required" });

    const group = await groupCollection.findOne({ _id: new ObjectId(groupId) });
    if (!group) return res.status(404).json({ message: "Group not found" });

    if (group.userEmail === email) {
      return res
        .status(400)
        .json({ message: "You are the creator of this group" });
    }

    if (group.members && group.members.includes(email)) {
      return res
        .status(400)
        .json({ message: "You have already joined this group" });
    }

    const result = await groupCollection.updateOne(
      { _id: new ObjectId(groupId) },
      { $addToSet: { members: email } }
    );

    res.send({ success: true, message: "Joined successfully", result });
  } catch (err) {
    res.status(500).json({ message: "Failed to join", error: err.message });
  }
});

// Joined Groups
app.get("/joined-groups/:email", verifyToken, async (req, res) => {
  try {
    const groups = await groupCollection
      .find({ members: req.params.email })
      .sort({ createdAt: -1 })
      .toArray();
    res.send(groups);
  } catch (err) {
    res
      .status(500)
      .json({ message: "Failed to fetch joined groups", error: err.message });
  }
});

if (process.env.NODE_ENV !== "production") {
  app.listen(port, () => {
    console.log(`StudyCircle server running on port ${port}`);
  });
}

export default app;
