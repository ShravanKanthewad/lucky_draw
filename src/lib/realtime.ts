import { useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';

type Table = 'registrations' | 'draw_history' | 'sms_logs' | 'whatsapp_log';

/**
 * Calls `onChange` (debounced) whenever rows change in the given tables.
 * Row Level Security applies: only signed-in admins receive events.
 */
export function useRealtime(tables: Table[], onChange: () => void, delayMs = 400) {
  const cb = useRef(onChange);
  cb.current = onChange;
  const key = tables.join(',');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fire = () => {
      clearTimeout(timer);
      timer = setTimeout(() => cb.current(), delayMs);
    };
    const channel = supabase.channel(`live-${key}-${Math.random().toString(36).slice(2, 8)}`);
    for (const table of key.split(',')) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, fire);
    }
    channel.subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [key, delayMs]);
}

/** Connection indicator for the "Live" badge. */
export function useRealtimeStatus(): boolean {
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const channel = supabase.channel(`status-${Math.random().toString(36).slice(2, 8)}`);
    channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'registrations' }, () => {});
    channel.subscribe((status) => setConnected(status === 'SUBSCRIBED'));
    return () => {
      supabase.removeChannel(channel);
    };
  }, []);
  return connected;
}
