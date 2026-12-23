// A project of CommonJS.
import sendoink = require('sendoink');

const client = new sendoink.SendOink('oink_live_...');

export const send = (): Promise<sendoink.AcceptedEmail> => client.emails.send({ from: 'a@acme.com', to: 'leo@example.com', subject: 'Hi', text: 'Hi' });

export const isLate = (error: unknown): boolean => error instanceof sendoink.SendOinkError && error.code === 'timeout';
