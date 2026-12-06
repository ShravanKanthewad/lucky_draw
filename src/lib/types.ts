export type FuelType = 'petrol' | 'diesel';
export type DrawType = FuelType | 'combined';
export type SmsStatus = 'pending' | 'not_configured' | 'sending' | 'sent' | 'delivered' | 'failed';
export type Source = 'online' | 'manual';

export interface Registration {
  id: string;
  entry_number: string;
  entry_seq: number;
  customer_name: string;
  mobile_number: string;
  vehicle_number: string | null;
  fuel_type: FuelType;
  registration_source: Source;
  sms_status: SmsStatus;
  is_disqualified: boolean;
  disqualified_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface DrawRecord {
  id: string;
  draw_number: number;
  request_id: string;
  prize_rank: number;
  draw_type: DrawType;
  winning_registration_id: string;
  winning_entry_number: string;
  winner_name: string;
  winner_mobile: string;
  winner_vehicle_number: string | null;
  winner_fuel_type: FuelType;
  prize_label: string | null;
  eligible_entry_count: number;
  eligible_snapshot: string[];
  snapshot_sha256: string;
  draw_timestamp: string;
  draw_metadata: Record<string, unknown>;
  conducted_by_email: string | null;
}

export interface SmsLog {
  id: string;
  registration_id: string | null;
  kind: 'confirmation' | 'winner' | 'test';
  draw_id: string | null;
  provider: string;
  mobile_number: string;
  message_preview: string | null;
  delivery_status: 'sending' | 'sent' | 'delivered' | 'failed';
  provider_message_id: string | null;
  provider_status: string | null;
  error_message: string | null;
  provider_response: unknown;
  attempt: number;
  is_test: boolean;
  created_at: string;
  updated_at: string;
}

export type PreviousWinnerPolicy = 'allow_all' | 'exclude_winning_entries' | 'exclude_winner_mobiles';

export interface SmsSettings {
  enabled: boolean;
  template_id: string;
  sender_id: string;
  dlt_template_id: string;
  var_name: string;
  var_fuel: string;
  var_entry: string;
  template_text: string;
  winner_template_id: string;
  winner_var_name: string;
  winner_var_entry: string;
  winner_var_prize: string;
  winner_template_text: string;
}

export interface DrawConfiguration {
  previous_winner_policy: PreviousWinnerPolicy;
  winners_per_draw: number;
  one_prize_per_customer: boolean;
  auto_winner_sms: boolean;
  prizes: Record<DrawType, string[]>;
}

export interface AdminSettings {
  campaign_name: string;
  campaign_status: 'open' | 'closed';
  campaign_start_date: string | null;
  campaign_end_date: string | null;
  prize_description: string | null;
  draw_date: string | null;
  announcement_text: string | null;
  closed_message: string | null;
  draw_configuration: DrawConfiguration;
  sms_settings: SmsSettings;
  updated_at: string;
}

export interface PublicCampaign {
  campaign_name: string;
  is_open: boolean;
  state: 'open' | 'closed' | 'not_started' | 'ended';
  campaign_start_date: string | null;
  campaign_end_date: string | null;
  prize_description: string | null;
  draw_date: string | null;
  announcement_text: string | null;
  closed_message: string | null;
  whatsapp_text?: string | null;
}

export interface DashboardStats {
  total: number;
  petrol: number;
  diesel: number;
  unique_mobiles: number;
  today: number;
  this_week: number;
  this_month: number;
  online: number;
  manual: number;
  sms_failed: number;
  sms_delivered: number;
  sms_sent: number;
  winners: number;
  counters: Record<FuelType, number>;
  daily: { day: string; petrol: number; diesel: number; total: number }[];
}

export interface RegisterResponse {
  registration: {
    id: string;
    entry_number: string;
    customer_name: string;
    mobile_number: string;
    vehicle_number: string | null;
    fuel_type: FuelType;
    registration_source: Source;
    created_at: string;
  };
  sms: 'queued' | 'not_configured';
}

export const DEFAULT_DRAW_CONFIG: DrawConfiguration = {
  previous_winner_policy: 'allow_all',
  winners_per_draw: 3,
  one_prize_per_customer: true,
  auto_winner_sms: true,
  prizes: {
    petrol: ['1st Prize', '2nd Prize', '3rd Prize'],
    diesel: ['1st Prize', '2nd Prize', '3rd Prize'],
    combined: ['1st Prize', '2nd Prize', '3rd Prize'],
  },
};

export function resolveDrawConfig(raw: Partial<DrawConfiguration> | null | undefined): DrawConfiguration {
  const r = raw ?? {};
  return {
    ...DEFAULT_DRAW_CONFIG,
    ...r,
    prizes: { ...DEFAULT_DRAW_CONFIG.prizes, ...(r.prizes ?? {}) },
  };
}

export const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
