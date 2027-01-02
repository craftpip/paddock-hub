// The Chrome without a window and the server of Paddock's website, which draw the previews. Paddock's repo has to be beside this folder.
import { fileURLToPath } from 'node:url';
export const ROOT = fileURLToPath(new URL('..', import.meta.url)); export { browser } from '../../paddock/site/chrome.js';
