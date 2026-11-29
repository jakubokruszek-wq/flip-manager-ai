import { createHash } from 'node:crypto';
import { googleTimedFields, type GoogleCalendarEvent } from './google-client';

// Stable within one owner + calendar. Retries never manufacture another row,
// and a copied event in another account cannot overwrite the original owner.
export function importedGoogleEventId(owner: string, calendar: string, event: string): string {
  const hex = createHash('sha256').update(JSON.stringify([owner, calendar, event])).digest('hex').slice(0, 32).split('');
  hex[12] = '8';
  hex[16] = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  const id = hex.join('');
  return `${id.slice(0,8)}-${id.slice(8,12)}-${id.slice(12,16)}-${id.slice(16,20)}-${id.slice(20)}`;
}

export function googleImportRow(owner: string, calendar: string, remote: GoogleCalendarEvent) {
  if (!remote.id || remote.status === 'cancelled') return null;
  // Current Manager editor handles single timed appointments. Do not silently
  // turn a recurring master or an all-day appointment into a one-off meeting.
  if (remote.recurrence?.length || !remote.start?.dateTime || !remote.end?.dateTime) return null;
  return {
    id: importedGoogleEventId(owner, calendar, remote.id), owner_id: owner,
    ...googleTimedFields(remote), kind: 'meeting', property_id: null,
    status: 'active', version: 1, google_synced_version: 1,
    google_event_id: remote.id, google_etag: remote.etag ?? null,
    google_last_error: null, google_conflict: null,
  };
}

export function mappedGoogleEvent(owner: string, calendar: string, localId: string, remote: GoogleCalendarEvent): boolean {
  return remote.extendedProperties?.private?.managerEventId === localId || importedGoogleEventId(owner, calendar, remote.id) === localId;
}
