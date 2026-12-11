// Mirrors app/api/schemas.py — keep field names/types in sync.

export type AlertStatus =
  | 'new'
  | 'reviewing'
  | 'confirmed'
  | 'false_positive'
  | 'auto_closed'
export type ConfidenceLevel = 'low' | 'medium' | 'high'
export type ReportPeriod = '24h' | '7d' | '30d'
export type TransactionDirection = 'sent' | 'received'
export type AlertAction = 'CREATE' | 'ESCALATE'
export type UserRole = 'analyst' | 'admin'

export interface CurrentUser {
  id: number
  username: string
  role: UserRole
}

export interface AuthSession {
  access_token: string
  token_type: 'bearer'
  username: string
  role: UserRole
}

export interface GraphNode {
  account_id: string
  fused_score: number | null
  confidence: ConfidenceLevel | null
}

export interface GraphEdge {
  sender: string
  receiver: string
  weight: number
  total_amount: number
}

export interface GraphSnapshot {
  window_start: string
  window_end: string
  nodes: GraphNode[]
  edges: GraphEdge[]
}

export interface PaginationMeta {
  page: number
  page_size: number
  total: number
  total_pages: number
}

export interface AlertAccountRef {
  account_id: string
}

export interface Alert {
  id: number
  account: AlertAccountRef
  risk_score: number
  pattern_type: string
  detected_at: string
  status: AlertStatus
  confidence: ConfidenceLevel
  updated_at: string
  is_escalated?: boolean
  ring_id?: string | null
  reviewed_by_username?: string | null
}

export interface AlertListResponse {
  items: Alert[]
  pagination: PaginationMeta
}

export interface EscalationHistoryEntry {
  escalated_at: string
  previous_confidence: ConfidenceLevel | null
  new_confidence: ConfidenceLevel
  previous_risk_score: number | null
  new_risk_score: number
}

export interface AlertDetail {
  id: number
  account: AlertAccountRef
  risk_score: number
  pattern_type: string
  detected_at: string
  status: AlertStatus
  confidence: ConfidenceLevel
  analyst_notes: string | null
  updated_at: string
  reviewed_at: string | null
  feature_breakdown: Record<string, unknown> | null
  escalation_history: EscalationHistoryEntry[]
  ring_id?: string | null
  reviewed_by_username?: string | null
}

export interface AlertStatusUpdate {
  status: AlertStatus
  analyst_notes?: string | null
}

export interface TransactionItem {
  id: number
  direction: TransactionDirection
  counterparty_id: string
  amount: number
  timestamp: string
}

export interface AccountDetail {
  account_id: string
  created_at: string
  last_active_at: string
  fused_score: number | null
  confidence: ConfidenceLevel | null
  transactions: TransactionItem[]
  connected_accounts: string[]
  connected_accounts_with_open_alerts: string[]
  pagination: PaginationMeta
}

export interface ScoreHistoryPoint {
  recorded_at: string
  score: number
}

export interface ScoreHistoryResponse {
  account_id: string
  points: ScoreHistoryPoint[]
}

export interface StatusBreakdown {
  new: number
  reviewing: number
  confirmed: number
  false_positive: number
  auto_closed: number
}

export interface ConfidenceBreakdown {
  low: number
  medium: number
  high: number
}

export interface DailyAlertCount {
  date: string
  count: number
}

export interface ReportSummary {
  period: ReportPeriod
  period_start: string
  period_end: string
  total_alerts: number
  by_status: StatusBreakdown
  by_confidence: ConfidenceBreakdown
  average_time_to_review_seconds: number | null
  daily_counts: DailyAlertCount[]
  min_reviewed_sample: number
}

// WebSocket live-feed message types (app/api/websocket.py)

export interface LiveTransaction {
  id: number
  sender: string
  receiver: string
  amount: number
  timestamp: string
}

export interface LiveTransactionMessage {
  type: 'transaction'
  timestamp: string
  data: LiveTransaction
}

export interface LiveAlertData {
  action: AlertAction
  id: number
  account_id: string
  risk_score: number
  confidence: ConfidenceLevel
  pattern_type: string
  status: AlertStatus
  detected_at: string
  ring_id?: string | null
}

export interface LiveAlertMessage {
  type: 'alert'
  timestamp: string
  data: LiveAlertData
}

export interface MetricsUpdate {
  active_node_count: number
  live_edge_count: number
  peak_fused_score: number
  active_alert_count: number
}

export interface LiveMetricsMessage {
  type: 'metrics_update'
  timestamp: string
  data: MetricsUpdate
}

export type LiveFeedMessage =
  | LiveTransactionMessage
  | LiveAlertMessage
  | LiveMetricsMessage

export interface GetAlertsParams {
  status?: AlertStatus
  statuses?: AlertStatus[]
  account_id?: string
  confidence?: ConfidenceLevel
  min_confidence?: ConfidenceLevel
  detected_after?: string
  sort_by?: 'detected_at' | 'risk_score'
  sort_dir?: 'asc' | 'desc'
  page?: number
  page_size?: number
}

export interface CalibrationLastAdjustment {
  at: string
  previous_percent: number
  new_percent: number
  action: string
  confirmed_rate: number
  sample_size: number
  reason: string
}

export interface CalibrationStatus {
  enabled: boolean
  confirmed_rate: number | null
  sample_size: number
  confirmed: number
  false_positive: number
  min_sample: number
  window_size: number
  target_band_low: number
  target_band_high: number
  step_percent_points: number
  clamp_low_percent: number
  clamp_high_percent: number
  cycles_per_calibration: number
  cycles_until_next: number | null
  skipped_reason: string | null
  last_adjustment: CalibrationLastAdjustment | null
  alert_top_percent: number
  alert_top_percentile: number
}

export type LabVerdict = 'caught' | 'missed' | 'left_alone' | 'false_alarm'

export interface LabScenario {
  key: string
  label: string
  story: string
  is_fraud: boolean
  minutes: number
}

export interface LabRun {
  scenario: LabScenario
  verdict: LabVerdict
  hubs: string[]
  members: string[]
  flagged: string[]
  reason: string | null
  ring_id: string | null
  detection_ms: number
  payments: { at: string; sender: string; receiver: string; amount: number }[]
}

export interface SystemKnobs {
  window_minutes: number
  secondary_window_minutes: number
  min_transactions_for_scoring: number
  gdi_min: number
  gdi_max: number
  default_alert_top_percent: number
  default_alert_top_percentile: number
  manual_alert_top_percent_min: number
  manual_alert_top_percent_max: number
  detection_cycle_interval_seconds: number
  metrics_broadcast_interval_seconds: number
  simulation_interval_seconds: number
  pool_size: number
  alert_staleness_hours: number
  min_reviewed_sample: number
  replay_step_seconds: number
  min_ring_member_count: number
}

export interface AppSettings {
  alert_top_percentile: number
  alert_top_percent: number
  mule_attack_probability: number
  slow_drip_attack_probability: number
  calibration_enabled: boolean
  calibration: CalibrationStatus | null
  system: SystemKnobs | null
}

export interface AppSettingsUpdate {
  alert_top_percentile?: number
  alert_top_percent?: number
  calibration_enabled?: boolean
}

export interface GetAccountDetailParams {
  page?: number
  page_size?: number
}

export type RingMemberRole = 'hub' | 'core' | 'fan-in' | 'fan-out' | 'peripheral'

export interface RingMember {
  account_id: string
  alert_id: number | null
  role: RingMemberRole | string
  status: AlertStatus | null
  confidence: ConfidenceLevel | null
  risk_score: number | null
  pattern_type: string | null
  detected_at: string | null
  is_escalated: boolean
}

export interface RingExplanation {
  hub_concentration: number | null
  external_edge_ratio: number | null
  member_count: number | null
  ring_risk_score: number | null
  reason: string | null
  detection_window: number | null
  core_account_ids: string[]
  peripheral_account_ids: string[]
  hub_alert_id: number | null
}

export interface RingListItem {
  ring_id: string
  hub_account_id: string | null
  member_count: number
  alert_count: number
  aggregate_risk_score: number
  confidence: ConfidenceLevel
  status: AlertStatus
  first_detected_at: string
  last_updated_at: string
  open_alert_count: number
  reviewed_by_username: string | null
}

export interface RingListResponse {
  items: RingListItem[]
  pagination: PaginationMeta
}

export interface RingDetail {
  ring_id: string
  hub_account_id: string | null
  member_count: number
  alert_count: number
  aggregate_risk_score: number
  confidence: ConfidenceLevel
  status: AlertStatus
  first_detected_at: string
  last_updated_at: string
  open_alert_count: number
  members: RingMember[]
  explanation: RingExplanation
  reviewed_by_username: string | null
}

export interface RingStatusUpdate {
  status: 'reviewing' | 'confirmed' | 'false_positive'
  analyst_notes?: string | null
}

export interface RingBulkUpdateResponse {
  ring_id: string
  target_status: AlertStatus
  updated_alert_ids: number[]
  skipped: { alert_id: number; account_id: string; reason: string }[]
  ring: RingDetail
}

export interface GetRingsParams {
  status?: AlertStatus
  statuses?: AlertStatus[]
  confidence?: ConfidenceLevel
  detected_after?: string
  sort_by?: 'detected_at' | 'risk_score'
  sort_dir?: 'asc' | 'desc'
  page?: number
  page_size?: number
}
