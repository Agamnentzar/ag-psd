import { renderInternals, type RenderRequest } from '../render';
import type { EngineRequestInfo } from './engine';

/** Both PhotoCraft adapters resolve the diagnostic path and warning set the same way. */
export function engineRequestInfo(request: RenderRequest): EngineRequestInfo {
	return {
		path: renderInternals.resolveTarget(request.layer ?? request.psd).path,
		untracked: request.changes.untrackedTextLayers,
	};
}
