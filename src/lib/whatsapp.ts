// One-tap WhatsApp messages sent by staff from the business WhatsApp on this
// device: we open WhatsApp with the text ready, staff press Send.
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { formatDate, formatShortTime, formatVehicle, fuelLabel } from './format';
import type { FuelType } from './types';

// Plain text only (no emoji): emoji in WhatsApp links break on some devices.
export const DEFAULT_WA_CONFIRMATION = `Namaste {name},

Thank you for registering for the *Shravan Petrol Pump Lucky Draw*!

Entry Number: *{entry}*
Fuel: {fuel}
Vehicle: {vehicle}
Date: {date}, {time}

Please keep this message safe. Best of luck!

नमस्ते {name},
श्रवण पेट्रोल पंप लकी ड्रॉ में पंजीकरण के लिए धन्यवाद!
आपका एंट्री नंबर: *{entry}*
शुभकामनाएँ!`;

export const DEFAULT_WA_WINNER = `Congratulations {name}!

Your *Shravan Petrol Pump Lucky Draw* entry *{entry}* has WON *{prize}*!

Please visit the pump with this message and your vehicle ({vehicle}) to collect your prize.

बधाई हो {name}! आपकी एंट्री *{entry}* ने *{prize}* जीता है!
इनाम लेने के लिए यह संदेश लेकर पंप पर आएँ।`;

export const WA_VARIABLES = ['name', 'entry', 'fuel', 'vehicle', 'date', 'time'] as const;

export interface WaEntry {
  id: string;
  entry_number: string;
  customer_name: string;
  mobile_number: string;
  vehicle_number: string | null;
  fuel_type: FuelType;
  created_at: string;
}

export function renderWa(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}

export function entryVars(e: WaEntry, prize?: string | null): Record<string, string> {
  return {
    name: e.customer_name,
    entry: e.entry_number,
    fuel: fuelLabel(e.fuel_type),
    vehicle: formatVehicle(e.vehicle_number),
    date: formatDate(e.created_at),
    time: formatShortTime(e.created_at),
    prize: prize || 'a prize',
  };
}

export const waUrl = (mobile: string, text: string) => `https://wa.me/91${mobile}?text=${encodeURIComponent(text)}`;

/**
 * Opens WhatsApp with the message and records it. Must be called directly from
 * a click handler (browsers block pop-ups opened later).
 */
export async function sendWhatsApp(opts: {
  registrationId: string;
  mobile: string;
  text: string;
  kind?: 'confirmation' | 'winner';
  drawId?: string | null;
}): Promise<void> {
  window.open(waUrl(opts.mobile, opts.text), '_blank', 'noopener');
  const { error } = await supabase.rpc('log_whatsapp', {
    p_registration_id: opts.registrationId,
    p_kind: opts.kind ?? 'confirmation',
    p_action: 'opened',
    p_draw_id: opts.drawId ?? null,
  });
  if (error) throw error;
}

/** From the public registration form (no admin login): open WhatsApp and record it. */
export function sendWhatsAppFromForm(registrationId: string, mobile: string, text: string): void {
  window.open(waUrl(mobile, text), '_blank', 'noopener');
  void supabase.rpc('log_whatsapp_from_form', { p_registration_id: registrationId });
}

export async function skipWhatsApp(registrationId: string): Promise<void> {
  const { error } = await supabase.rpc('log_whatsapp', { p_registration_id: registrationId, p_kind: 'confirmation', p_action: 'skipped' });
  if (error) throw error;
}

export interface WaTemplates {
  confirmation: string;
  winner: string;
}

/** Message texts from Settings (stored in admin_settings.sms_settings), with defaults. */
export function useWaTemplates(): [WaTemplates, (t: WaTemplates) => Promise<void>] {
  const [t, setT] = useState<WaTemplates>({ confirmation: DEFAULT_WA_CONFIRMATION, winner: DEFAULT_WA_WINNER });
  useEffect(() => {
    supabase.from('admin_settings').select('sms_settings').eq('id', true).single().then(({ data }) => {
      const s = (data?.sms_settings ?? {}) as Record<string, unknown>;
      setT({
        confirmation: (s.whatsapp_text as string) || DEFAULT_WA_CONFIRMATION,
        winner: (s.whatsapp_winner_text as string) || DEFAULT_WA_WINNER,
      });
    });
  }, []);
  const save = async (next: WaTemplates) => {
    // Merge so the SMS settings stored in the same column are kept.
    const { data, error } = await supabase.from('admin_settings').select('sms_settings').eq('id', true).single();
    if (error) throw error;
    const merged = { ...(data.sms_settings as object), whatsapp_text: next.confirmation, whatsapp_winner_text: next.winner };
    const res = await supabase.from('admin_settings').update({ sms_settings: merged }).eq('id', true);
    if (res.error) throw res.error;
    setT(next);
  };
  return [t, save];
}
