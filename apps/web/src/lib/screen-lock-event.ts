/**
 * Sent by api() when the API answers 423: the sign-in was locked (ADR-125), here or on another tab. Kept in its own
 * file so every screen's first script carries only this name, not the screen lock.
 */
export const LOCKED_EVENT = "bukzora:screen-locked";
