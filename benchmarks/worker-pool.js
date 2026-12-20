// Use the browser's worker protocol in the Node benchmarks.
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

if (!isMainThread) {
    global.importScripts = (...files) => {
        for (const file of files) {
            vm.runInThisContext(fs.readFileSync(path.join(workerData, file), "utf8"), { filename: file });
        }
    };
    global.postMessage = message => parentPort.postMessage(message);
    importScripts("ai-worker.js");
    parentPort.on("message", data => {
        if (data.type === "newGame") {
            transpositionTable.fill(null);
            evalBoards.fill(0);
            if (typeof pawnCache !== "undefined") pawnCache.fill(null);
        } else {
            onmessage({ data });
        }
    });
    parentPort.postMessage("ready");
}

async function startWorkers(root, count) {
    const threads = [];
    const stop = () => Promise.all(threads.map(thread => thread.terminate()));
    try {
        await Promise.all(Array.from({ length: count }, (_, i) => new Promise((resolve, reject) => {
            const thread = new Worker(__filename, { workerData: root });
            threads.push(thread);
            const worker = { postMessage: data => thread.postMessage(data) };
            aiWorkerPool.push(worker);
            thread.on("error", err => { reject(err); pendingAiRejects[i]?.(err); });
            thread.on("message", data => data === "ready" ? resolve() : worker.onmessage({ data }));
        })));
        return stop;
    } catch (error) {
        await stop();
        throw error;
    }
}

module.exports = { startWorkers };
