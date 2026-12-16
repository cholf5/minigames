/**
 * AI worker: keeps the hard search off the main thread so the board and buttons stay
 * responsive while the computer thinks. Vite bundles this file as a separate module
 * worker; the UI falls back to a synchronous search if workers are unavailable.
 */

import { chooseMove, type AiRequest, type AiResponse } from './ai';
import { boardFromCells } from './engine';

interface WorkerScope {
  addEventListener(type: 'message', listener: (event: MessageEvent<AiRequest>) => void): void;
  postMessage(message: AiResponse): void;
}

const scope = self as unknown as WorkerScope;

scope.addEventListener('message', (event) => {
  const request = event.data;
  if (!request || typeof request.requestId !== 'number') return;
  const move = chooseMove(boardFromCells(request.cells), request.player, request.difficulty);
  scope.postMessage({ requestId: request.requestId, move });
});
