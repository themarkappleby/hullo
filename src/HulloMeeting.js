/**
 * Sits on top of Meeting and adds functionality specific to Hullo.
 * Generates cryptographic high-entropy meeting codes and stores them in the URL hash
 * (rather than query params) so active room codes don't leak to analytics or Referer headers.
 */

import Meeting from './Meeting';

const NAMESPACE = 'hullo';
// 32-char unambiguous lowercase alphabet (excludes 0/o and 1/i/l); 12 chars = 60 bits of entropy.
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const CODE_LENGTH = 12;
const VALID_CODE_PATTERN = /^[a-z0-9]{6,32}$/;

export function normalizeMeetingCode(raw) {
    if (typeof raw !== 'string') return '';
    return raw.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 32);
}

export function formatMeetingCode(raw) {
    const clean = normalizeMeetingCode(raw);
    if (clean.length === CODE_LENGTH) {
        return `${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}`;
    }
    return clean;
}

export function isValidMeetingCode(raw) {
    const clean = normalizeMeetingCode(raw);
    return VALID_CODE_PATTERN.test(clean);
}

export function generateMeetingCode() {
    const bytes = new Uint8Array(CODE_LENGTH);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < CODE_LENGTH; i++) {
            bytes[i] = Math.floor(Math.random() * 256);
        }
    }
    let raw = '';
    for (let i = 0; i < CODE_LENGTH; i++) {
        // 256 is an exact multiple of 32, so modulo has zero bias
        raw += CODE_ALPHABET[bytes[i] & 31];
    }
    return formatMeetingCode(raw);
}

export function getMeetingCodeFromLocation(loc = window.location) {
    if (!loc) return '';
    // Prefer URL fragment (#id=...) so codes aren't sent in HTTP requests or Referer headers
    if (loc.hash) {
        const hashContent = loc.hash.startsWith('#') ? loc.hash.slice(1) : loc.hash;
        const hashParams = new URLSearchParams(hashContent);
        const hashId = hashParams.get('id');
        if (hashId && isValidMeetingCode(hashId)) {
            return formatMeetingCode(hashId);
        }
    }
    // Backward-compatible fallback for legacy ?id=... invite links
    if (loc.search) {
        const searchParams = new URLSearchParams(loc.search);
        const queryId = searchParams.get('id');
        if (queryId && isValidMeetingCode(queryId)) {
            return formatMeetingCode(queryId);
        }
    }
    return '';
}

export default class HulloMeeting extends Meeting {
    id = null;

    constructor(id) {
        const displayCode = id && isValidMeetingCode(id) ? formatMeetingCode(id) : generateMeetingCode();
        const canonicalCode = normalizeMeetingCode(displayCode);
        const meetingId = `${NAMESPACE}-${canonicalCode}`;
        super(meetingId);
        this.id = meetingId;
        this.code = displayCode;

        const url = new URL(window.location.href);
        // Strip legacy ?id=... query parameter and store in the URL hash instead
        url.searchParams.delete('id');
        url.hash = `id=${encodeURIComponent(displayCode)}`;
        window.history.replaceState(null, '', url.toString());
    }
}