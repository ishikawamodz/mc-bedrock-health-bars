export const AIM_HOLD_TICKS = 6;
export const AIM_MAX_DISTANCE = 16;

/**
 * Pure reference-counted multi-viewer aim tracker with tick-based hysteresis.
 * Tracks `targetId -> Map<viewerId, lastSeenTick>` and `viewerId -> activeTargetId`
 * so multiple players hovering the same mob never race or flicker.
 */
export class AimTracker {
  /**
   * @param {number} [holdTicks=AIM_HOLD_TICKS]
   */
  constructor(holdTicks = AIM_HOLD_TICKS) {
    this._holdTicks = Number.isFinite(holdTicks) && holdTicks >= 0 ? Math.floor(holdTicks) : AIM_HOLD_TICKS;
    /** @type {Map<string, Map<string, number>>} */
    this._targets = new Map();
    /** @type {Map<string, string>} */
    this._viewerTargets = new Map();
  }

  /**
   * Records that `viewerId` is currently aiming at `targetId` at `tick`.
   * If `viewerId` was previously aiming at a different target, releases the
   * previous viewer reference immediately and reports it when its count hits 0.
   *
   * @param {string} viewerId
   * @param {string} targetId
   * @param {number} tick
   * @returns {{ activated: boolean, releasedTargets: string[] }}
   */
  recordAim(viewerId, targetId, tick) {
    const releasedTargets = [];
    const prevTargetId = this._viewerTargets.get(viewerId);

    if (prevTargetId !== undefined && prevTargetId !== targetId) {
      const prevViewers = this._targets.get(prevTargetId);
      if (prevViewers) {
        prevViewers.delete(viewerId);
        if (prevViewers.size === 0) {
          this._targets.delete(prevTargetId);
          releasedTargets.push(prevTargetId);
        }
      }
    }

    let viewers = this._targets.get(targetId);
    const activated = !viewers;
    if (!viewers) {
      viewers = new Map();
      this._targets.set(targetId, viewers);
    }

    viewers.set(viewerId, tick);
    this._viewerTargets.set(viewerId, targetId);

    return { activated, releasedTargets };
  }

  /**
   * Prunes any `(targetId, viewerId)` entries whose age exceeds `holdTicks`
   * and returns all target IDs whose viewer count dropped to zero.
   *
   * @param {number} currentTick
   * @returns {string[]}
   */
  pruneExpired(currentTick) {
    const releasedTargets = [];

    for (const [targetId, viewers] of this._targets.entries()) {
      for (const [viewerId, lastSeenTick] of viewers.entries()) {
        if (currentTick - lastSeenTick > this._holdTicks) {
          viewers.delete(viewerId);
          if (this._viewerTargets.get(viewerId) === targetId) {
            this._viewerTargets.delete(viewerId);
          }
        }
      }

      if (viewers.size === 0) {
        this._targets.delete(targetId);
        releasedTargets.push(targetId);
      }
    }

    return releasedTargets;
  }

  /**
   * Immediately removes a viewer (e.g. on playerLeave) and returns any target
   * IDs whose viewer count dropped to zero.
   *
   * @param {string} viewerId
   * @returns {string[]}
   */
  removeViewer(viewerId) {
    const releasedTargets = [];
    const targetId = this._viewerTargets.get(viewerId);
    if (targetId === undefined) {
      return releasedTargets;
    }

    this._viewerTargets.delete(viewerId);
    const viewers = this._targets.get(targetId);
    if (viewers) {
      viewers.delete(viewerId);
      if (viewers.size === 0) {
        this._targets.delete(targetId);
        releasedTargets.push(targetId);
      }
    }

    return releasedTargets;
  }

  /**
   * Immediately removes a target (e.g. on entityDie/entityRemove) and cleans up
   * all viewer pointers referencing it.
   *
   * @param {string} targetId
   * @returns {boolean}
   */
  removeTarget(targetId) {
    const viewers = this._targets.get(targetId);
    if (!viewers) {
      return false;
    }

    for (const viewerId of viewers.keys()) {
      if (this._viewerTargets.get(viewerId) === targetId) {
        this._viewerTargets.delete(viewerId);
      }
    }

    this._targets.delete(targetId);
    return true;
  }

  /**
   * @param {string} targetId
   * @returns {boolean}
   */
  isTargeted(targetId) {
    return this._targets.has(targetId);
  }

  /**
   * @returns {string[]}
   */
  getActiveTargetIds() {
    return [...this._targets.keys()];
  }

  /**
   * @returns {number}
   */
  get size() {
    return this._targets.size;
  }
}
