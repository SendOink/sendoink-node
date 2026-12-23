// A small HTTP server that stands for the API: it plays the answers it was given, and keeps what it was asked.
import { createServer } from 'node:http';
import { SendOink } from 'sendoink';

export const KEY = 'oink_live_7Hk2mQ9xWz4RtLp8Nv3Bc6Yd1Fg5Js0AeUiQwE';
export const ID = '019b4f0a-7c1e-7d3a-9f52-3b8e6a4c2d10';

/**
 * Each answer is `{ status, headers, body }` or a function that takes the response. The last one answers whatever comes after.
 */
export async function fakeApi(t, ...answers) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const chunks = [];

    for await (const chunk of request) {
      chunks.push(chunk);
    }

    const received = { method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() };
    requests.push(received);

    const answer = answers.length > 1 ? answers.shift() : answers[0];

    if (typeof answer === 'function') {
      return answer(response, received);
    }

    const { status = 200, headers = {}, body = {} } = answer ?? {};
    const isText = typeof body === 'string' || Buffer.isBuffer(body);

    response.writeHead(status, { 'Content-Type': isText ? 'text/html' : 'application/json', ...headers });
    response.end(isText ? body : JSON.stringify(body));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  t.after(() => {
    server.closeAllConnections();
    server.close();
  });

  const url = `http://127.0.0.1:${server.address().port}`;

  return { url, requests, client: (options) => new SendOink(KEY, { baseUrl: url, ...options }) };
}

/** An error as the API writes one. */
export function refusal(status, code, { message = 'The reason.', fields, headers } = {}) {
  return { status, headers, body: { error: { code, message, ...(fields && { fields }) }, name: code, message, statusCode: status } };
}

/** Cuts the connection without an answer. */
export function hangUp(response) {
  response.destroy();
}

/**
 * Makes the waits between tries last no time, and gives the list of how long each would have been.
 */
export function skipWaits(t, timeout = 30_000) {
  const waits = [];
  const { setTimeout: real } = globalThis;

  t.after(() => {
    globalThis.setTimeout = real;
  });

  globalThis.setTimeout = (callback, milliseconds, ...rest) => {
    // The time each try may take is a timer too, and stays.
    if (milliseconds === timeout || !new Error().stack.includes('transport.js')) {
      return real(callback, milliseconds, ...rest);
    }

    waits.push(milliseconds);

    return real(callback, 0, ...rest);
  };

  return waits;
}

/** What a promise rejects with. */
export async function rejection(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }

  throw new Error('It was to be refused, and it was not.');
}

export const EMAIL = { from: 'Acme <hello@acme.com>', to: 'leo@example.com', subject: 'Your receipt', html: '<p>Thanks, Leo.</p>' };
