// @ts-check
import net from 'node:net';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';

/**
 * Malware scanning for finished uploads.
 *
 * A scanner takes the object's bytes as an async iterable and answers:
 * - `clean` or `infected` (with the signature name, which is logged but never shown to users);
 * - `skipped` when no scanner is configured (development, or production with FILE_SCAN_OPTIONAL=true);
 * - `error` when the scanner could not answer. Uploads then fail closed: the file is not accepted.
 *
 * @typedef {{ result: 'clean' | 'infected' | 'skipped' | 'error', signature?: string }} ScanResult
 * @typedef {(chunks: AsyncIterable<Buffer>) => Promise<ScanResult>} Scanner
 */

/** @type {Scanner} */
const noScanner = async () => ({ result: 'skipped' });

/**
 * clamd INSTREAM over TCP: `zINSTREAM\0`, then chunks prefixed with a 4-byte big-endian length, then a
 * zero-length chunk. The reply is `stream: OK` or `stream: <name> FOUND`.
 * @param {{ host: string, port: number, timeoutMs: number }} o
 * @returns {Scanner}
 */
export function clamavScanner(o) {
  return (chunks) =>
    new Promise((resolve) => {
      let reply = '';
      let settled = false;
      /** @param {ScanResult} r */
      const done = (r) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(r);
      };
      const socket = net.createConnection({ host: o.host, port: o.port });
      socket.setTimeout(o.timeoutMs, () => done({ result: 'error' }));
      socket.on('error', () => done({ result: 'error' }));
      socket.on('data', (d) => {
        reply += d.toString('utf8');
      });
      socket.on('end', () => {
        const text = reply.replace(/\0/g, '').trim();
        if (/^stream: OK$/.test(text)) return done({ result: 'clean' });
        const found = /^stream: (.+) FOUND$/.exec(text);
        if (found) return done({ result: 'infected', signature: found[1].slice(0, 200) });
        return done({ result: 'error' });
      });
      socket.on('connect', async () => {
        try {
          socket.write('zINSTREAM\0');
          for await (const chunk of chunks) {
            const len = Buffer.alloc(4);
            len.writeUInt32BE(chunk.length);
            if (!socket.write(Buffer.concat([len, chunk]))) await new Promise((r) => socket.once('drain', r));
          }
          socket.end(Buffer.alloc(4));
        } catch {
          done({ result: 'error' });
        }
      });
    });
}

/** @type {Scanner | null} */
let override = null;
/** Test helper: replace the scanner (null restores the configured one). */
export function setScanner(s) {
  override = s;
}

/** @param {AsyncIterable<Buffer>} chunks @returns {Promise<ScanResult>} */
export async function scanUpload(chunks) {
  if (override) return override(chunks);
  const e = env();
  const scanner =
    e.FILE_SCAN_PROVIDER === 'clamav'
      ? clamavScanner({ host: e.CLAMAV_HOST, port: e.CLAMAV_PORT, timeoutMs: e.CLAMAV_TIMEOUT_MS })
      : noScanner;
  const r = await scanner(chunks);
  if (r.result === 'error') logger.warn({ provider: e.FILE_SCAN_PROVIDER }, 'Upload scan failed');
  return r;
}
