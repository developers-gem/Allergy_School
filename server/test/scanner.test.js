import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { clamavScanner } from '../src/modules/files/scanner.js';

/** A fake clamd that reads one INSTREAM request and answers with `reply(bytes)`. */
function fakeClamd(reply) {
  const server = net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      const cmd = 'zINSTREAM\0';
      if (buf.length < cmd.length) return;
      let off = cmd.length;
      const body = [];
      while (off + 4 <= buf.length) {
        const len = buf.readUInt32BE(off);
        if (len === 0) {
          socket.end(`${reply(Buffer.concat(body))}\0`);
          return;
        }
        if (off + 4 + len > buf.length) return;
        body.push(buf.subarray(off + 4, off + 4 + len));
        off += 4 + len;
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

let server;
afterEach(() => server?.close());
async function* chunks(...parts) {
  for (const p of parts) yield Buffer.from(p);
}

describe('clamd INSTREAM scanner', () => {
  it('streams the bytes in length-prefixed chunks and reads clean and infected replies', async () => {
    server = await fakeClamd((bytes) =>
      bytes.toString().includes('EICAR') ? 'stream: Eicar-Test-Signature FOUND' : 'stream: OK',
    );
    const scan = clamavScanner({ host: '127.0.0.1', port: server.address().port, timeoutMs: 2000 });
    expect(await scan(chunks('hello ', 'world'))).toEqual({ result: 'clean' });
    expect(await scan(chunks('X5O!P%@AP', 'EICAR-STANDARD'))).toEqual({
      result: 'infected',
      signature: 'Eicar-Test-Signature',
    });
  });

  it('reports an error for unknown replies and when clamd is unreachable', async () => {
    server = await fakeClamd(() => 'INSTREAM size limit exceeded. ERROR');
    const port = server.address().port;
    expect((await clamavScanner({ host: '127.0.0.1', port, timeoutMs: 2000 })(chunks('a'))).result).toBe(
      'error',
    );
    server.close();
    server = null;
    expect((await clamavScanner({ host: '127.0.0.1', port, timeoutMs: 2000 })(chunks('a'))).result).toBe(
      'error',
    );
  });
});
