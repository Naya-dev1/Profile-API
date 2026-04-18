require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const fetch = require("node-fetch");
function uuidv7() {
  const now = Date.now();
  const timeHigh = Math.floor(now / 0x100000000);
  const timeLow = now & 0xffffffff;
  const rand = new Uint8Array(10);
  crypto.getRandomValues(rand);
  const hex = [
    timeHigh.toString(16).padStart(8, "0"),
    timeLow.toString(16).padStart(8, "0"),
    (0x7000 | (rand[0] << 4) | (rand[1] & 0xf)).toString(16),
    (0x8000 | (rand[2] << 6) | (rand[3] & 0x3f)).toString(16).padStart(4, "0"),
    Array.from(rand.slice(4)).map(b => b.toString(16).padStart(2, "0")).join(""),
  ];
  return `${hex[0].slice(0,8)}-${hex[0].slice(8)}${hex[1].slice(0,4)}-${hex[1].slice(4)}-${hex[2]}-${hex[3]}-${hex[4]}`;
}
const Profile = require("./model");

const app = express();
app.use(express.json());

// CORS
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// MongoDB connection (cached for Vercel serverless)
let isConnected = false;
async function connectDB() {
  if (isConnected) return;
  await mongoose.connect(process.env.MONGODB_URI);
  isConnected = true;
}

// ── Helpers ──
function getAgeGroup(age) {
  if (age <= 12) return "child";
  if (age <= 19) return "teenager";
  if (age <= 59) return "adult";
  return "senior";
}

async function fetchAllAPIs(name) {
  const encoded = encodeURIComponent(name);
  const [gRes, aRes, nRes] = await Promise.all([
    fetch(`https://api.genderize.io?name=${encoded}`),
    fetch(`https://api.agify.io?name=${encoded}`),
    fetch(`https://api.nationalize.io?name=${encoded}`),
  ]);

  if (!gRes.ok) throw { status: 502, api: "Genderize" };
  if (!aRes.ok) throw { status: 502, api: "Agify" };
  if (!nRes.ok) throw { status: 502, api: "Nationalize" };

  const [gData, aData, nData] = await Promise.all([
    gRes.json(),
    aRes.json(),
    nRes.json(),
  ]);

  // Edge cases
  if (!gData.gender || gData.count === 0)
    throw { status: 502, api: "Genderize" };
  if (!aData.age) throw { status: 502, api: "Agify" };
  if (!nData.country || nData.country.length === 0)
    throw { status: 502, api: "Nationalize" };

  // Pick highest probability country
  const topCountry = nData.country.reduce((a, b) =>
    a.probability > b.probability ? a : b,
  );

  return {
    gender: gData.gender,
    gender_probability: gData.probability,
    sample_size: gData.count,
    age: aData.age,
    age_group: getAgeGroup(aData.age),
    country_id: topCountry.country_id,
    country_probability: topCountry.probability,
  };
}

// ── POST /api/profiles ──
app.post("/api/profiles", async (req, res) => {
  try {
    await connectDB();

    const { name } = req.body;

    if (name === undefined || name === "") {
      return res
        .status(400)
        .json({ status: "error", message: "Missing or empty name" });
    }

    if (typeof name !== "string") {
      return res
        .status(422)
        .json({ status: "error", message: "name must be a string" });
    }

    const normalizedName = name.toLowerCase().trim();

    // Duplicate check
    const existing = await Profile.findOne({ name: normalizedName });
    if (existing) {
      return res.status(200).json({
        status: "success",
        message: "Profile already exists",
        data: existing.toObject({
          versionKey: false,
          transform: (doc, ret) => {
            delete ret._id;
            return ret;
          },
        }),
      });
    }

    // Fetch from all 3 APIs
    const apiData = await fetchAllAPIs(normalizedName);

    const profile = new Profile({
      id: uuidv7(),
      name: normalizedName,
      ...apiData,
      created_at: new Date().toISOString(),
    });

    await profile.save();

    const saved = profile.toObject({ versionKey: false });
    delete saved._id;

    return res.status(201).json({ status: "success", data: saved });
  } catch (err) {
    if (err.api) {
      return res.status(502).json({
        status: "error",
        message: `${err.api} returned an invalid response`,
      });
    }
    console.error(err);
    return res
      .status(500)
      .json({ status: "error", message: "Internal server error" });
  }
});

// ── GET /api/profiles ──
app.get("/api/profiles", async (req, res) => {
  try {
    await connectDB();

    const { gender, country_id, age_group } = req.query;
    const filter = {};

    if (gender) filter.gender = gender.toLowerCase();
    if (country_id) filter.country_id = country_id.toUpperCase();
    if (age_group) filter.age_group = age_group.toLowerCase();

    const profiles = await Profile.find(filter).select("-_id -__v");

    const data = profiles.map((p) => ({
      id: p.id,
      name: p.name,
      gender: p.gender,
      age: p.age,
      age_group: p.age_group,
      country_id: p.country_id,
    }));

    return res
      .status(200)
      .json({ status: "success", count: data.length, data });
  } catch (err) {
    console.error(err);
    return res
      .status(500)
      .json({ status: "error", message: "Internal server error" });
  }
});

// ── GET /api/profiles/:id ──
app.get("/api/profiles/:id", async (req, res) => {
  try {
    await connectDB();

    const profile = await Profile.findOne({ id: req.params.id }).select(
      "-_id -__v",
    );
    if (!profile) {
      return res
        .status(404)
        .json({ status: "error", message: "Profile not found" });
    }

    return res.status(200).json({ status: "success", data: profile });
  } catch (err) {
    console.error(err);
    return res
      .status(500)
      .json({ status: "error", message: "Internal server error" });
  }
});

// ── DELETE /api/profiles/:id ──
app.delete("/api/profiles/:id", async (req, res) => {
  try {
    await connectDB();

    const profile = await Profile.findOneAndDelete({ id: req.params.id });
    if (!profile) {
      return res
        .status(404)
        .json({ status: "error", message: "Profile not found" });
    }

    return res.sendStatus(204);
  } catch (err) {
    console.error(err);
    return res
      .status(500)
      .json({ status: "error", message: "Internal server error" });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

module.exports = app;
