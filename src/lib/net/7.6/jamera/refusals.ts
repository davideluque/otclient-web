import { refusalClassifier } from '../../common/reconnect';

/** First lines of the refusals that pass by themselves (protocol76.cpp :289-376, :451; protocollogin.cpp :91). */
const TEMPORARY_REFUSALS = [
  'You are already logged in.',
  'You may only login with one character per account.',
  'The game is just going down.',
  'Server is closed to maintenance.',
  'Gameworld is starting up. Please wait.',
];
/** The server's per-address limit: more attempts keep it closed (protocol76.cpp:461). */
const LOGIN_BLOCK = 'Too many connections attempts from this IP. Try again later.';
/** LoginTimeout in the server's config.lua. */
export const LOGIN_BLOCK_MINUTES = 1;

export const classifyRefusal = refusalClassifier(TEMPORARY_REFUSALS, LOGIN_BLOCK);
