const baseUrl = process.env.ATLAS_IMPORT_WORKER_BASE_URL || "http://atlas-app:3000";
const token = process.env.ATLAS_INTERNAL_WORKER_TOKEN;
const intervalMs = Math.max(500, Number(process.env.ATLAS_IMPORT_WORKER_INTERVAL_MS || 2000));
const workerId = process.env.HOSTNAME || `atlas2-import-${process.pid}`;
const concurrency = Math.max(1, Math.min(4, Number(process.env.ATLAS_IMPORT_WORKER_CONCURRENCY || 2)));

if (!token) {
  console.error("ATLAS_INTERNAL_WORKER_TOKEN is required");
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function work(slot) {
  while (true) {
    try {
      const response = await fetch(`${baseUrl}/api/internal/atlas2/import-worker`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "X-Atlas-Worker-Id": `${workerId}-${slot}` },
      });
      if (!response.ok) throw new Error(`worker endpoint returned ${response.status}`);
      const result = await response.json();
      if (!result.processed) await sleep(intervalMs);
    } catch (error) {
      console.error(new Date().toISOString(), error instanceof Error ? error.message : error);
      await sleep(Math.max(intervalMs, 5000));
    }
  }
}

await Promise.all(Array.from({ length: concurrency }, (_, index) => work(index + 1)));
