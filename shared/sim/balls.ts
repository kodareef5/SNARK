// What the server and the client must agree on about soul balls (server/balls.ts; planning/workstreams/soul-ball.md).

/** Metres from the eye within which the tame looked at is kept. Chosen: twice the use key's reach, a throw's worth. */
export const KEEP_REACH = 6;
/** Metres from the eye within which a kept tame is loosed where the survivor looks. Chosen. */
export const LOOSE_REACH = 12;
/** Metres from the body's eye within which a tame played from its ball is recalled: a water species's as far as a loose, since the body stands ashore. */
export const recallReach = (aquatic: boolean): number => aquatic ? LOOSE_REACH : KEEP_REACH;

/**
 * A ball's click, in ticks of its act (planning/workstreams/soul-show.md): the server keeps or looses at BALL_RELEASE,
 * as the ball leaves the hand. Everything after is drawn by the client from the thrower's act and EVENT_BALL.
 */
export const BALL_TICKS = 48;
export const BALL_RELEASE = 7;
/** The ball reaches its place and opens there, and has opened. */
export const BALL_OPEN = 14;
export const BALL_OPENED = 16;
/** The stream runs from BALL_OPENED until the ball shuts at BALL_SHUT, and it has shut at BALL_SHUT_DONE. */
export const BALL_SHUT = 34;
export const BALL_SHUT_DONE = 36;
/** It flies back and is in the hand at BALL_CATCH. The act ends at BALL_TICKS. */
export const BALL_CATCH = 42;
/** Metres short of the body's side the ball opens at, and the share of the body's height. Chosen, to frame all three. */
export const BALL_SHORT = 0.6;
export const BALL_HIGH = 0.6;
