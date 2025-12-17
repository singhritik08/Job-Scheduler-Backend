require("dotenv").config();
const express = require("express");
const { Pool } = require("pg");
const axios = require("axios");
const cors = require("cors");

const app = express();
app.use(express.json());
app.use(cors());

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false,
  },
});

// POST /jobs - Create a job
app.post("/jobs", async (req, res) => {
  const { taskName, payload, priority } = req.body;

  if (!taskName || !priority) {
    return res.status(400).json({ error: "taskName and priority are required" });
  }

  try {
    const result = await pool.query(
      `INSERT INTO jobs (taskname, payload, priority)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [taskName, payload || {}, priority]
    );

    res.status(201).json({ id: result.rows[0].id });
  } catch (err) {
    console.error("Create job error:", err.message);
    res.status(500).json({ error: "Database error" });
  }
});

// GET /jobs - List jobs with optional filters
app.get("/jobs", async (req, res) => {
  const { status, priority } = req.query;

  let query = "SELECT * FROM jobs";
  const values = [];
  let index = 1;

  if (status || priority) {
    query += " WHERE";
  }

  if (status) {
    query += ` status = $${index++}`;
    values.push(status);
  }

  if (status && priority) {
    query += " AND";
  }

  if (priority) {
    query += ` priority = $${index++}`;
    values.push(priority);
  }

  query += " ORDER BY created_at DESC";

  try {
    const result = await pool.query(query, values);
    res.json(result.rows);
  } catch (err) {
    console.error("Fetch jobs error:", err.message);
    res.status(500).json({ error: "Database error" });
  }
});

// GET /jobs/:id 
app.get("/jobs/:id", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT * FROM jobs WHERE id = $1",
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Job not found" });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error("Get job error:", err.message);
    res.status(500).json({ error: "Database error" });
  }
});


// POST /run-job/:id - Simulate execution + webhook
app.post("/run-job/:id", async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Set job to running
    await client.query(
      "UPDATE jobs SET status = $1 WHERE id = $2",
      ["running", req.params.id]
    );

    // Simulate 3s execution
    await new Promise((resolve) => setTimeout(resolve, 3000));

    // Set job to completed
    const result = await client.query(
      `UPDATE jobs
       SET status = $1
       WHERE id = $2
       RETURNING *`,
      ["completed", req.params.id]
    );

    const job = result.rows[0];
    await client.query("COMMIT");

    // Webhook payload
    const webhookPayload = {
      jobId: job.id,
      taskName: job.taskname,
      priority: job.priority,
      payload: job.payload,
      status: job.status,
      completedAt: job.updated_at || new Date(),
    };

    // Trigger webhook
    try {
      await axios.post(
        process.env.WEBHOOK_URL || "https://webhook.site/your-id",
        webhookPayload
      );
      console.log("Webhook sent successfully");
    } catch (webhookErr) {
      console.error("Webhook failed:", webhookErr.message);
    }

    res.json({ message: "Job completed and webhook triggered" });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Run job error:", err.message);
    res.status(500).json({ error: "Job processing failed" });
  } finally {
    client.release();
  }
});

app.listen(process.env.PORT, () => {
  console.log(`🚀 Backend running on port ${process.env.PORT}`);
});
