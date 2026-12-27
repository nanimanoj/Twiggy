/** Exact TypeScript interfaces matching the FastAPI Pydantic v2 schemas. */

export type DietType = "veg" | "jain" | "egg" | "nonveg";

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

export interface UserProfile {
  diet: DietType;
  allergens: string[];
  city: string;
  budget_paise: number | null;
  budget_rupees: number | null;
  delivery_address: string | null;
  updated_at: string;
}

export interface UserResponse {
  id: string;
  email: string;
  full_name: string;
  phone_number?: string | null;
  phone_verified?: boolean;
  google_linked?: boolean;
  auth_provider?: string;
  is_eval_user: boolean;
  is_active: boolean;
  created_at: string;
  profile: UserProfile;
}

export interface AuthConfigResponse {
  google_enabled: boolean;
  google_client_id: string | null;
  phone_otp_enabled: boolean;
  otp_expiry_seconds: number;
  otp_resend_cooldown_seconds: number;
}

export interface OtpSendResponse {
  sent: boolean;
  phone_number: string;
  phone_masked: string;
  expires_in_seconds: number;
  resend_after_seconds: number;
  dev_otp?: string | null;
}

export interface OtpVerifyPayload {
  phone_number: string;
  otp: string;
  purpose: "login" | "register";
  full_name?: string;
  email?: string | null;
  diet?: DietType;
  allergens?: string[];
  city?: string;
  budget?: number | null;
  delivery_address?: string | null;
}

export interface GoogleAuthPayload {
  id_token: string;
  diet?: DietType;
  allergens?: string[];
  city?: string;
  budget?: number | null;
  delivery_address?: string | null;
}

export interface AuthResponse {
  token: string;
  token_type: string;
  expires_at: string;
  user: UserResponse;
}

export interface RegisterPayload {
  email: string;
  password: string;
  full_name: string;
  diet: DietType;
  allergens: string[];
  city: string;
  budget?: number | null;
  delivery_address?: string | null;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface ProfileUpdatePayload {
  full_name?: string;
  email?: string;
  diet?: DietType;
  allergens?: string[];
  city?: string;
  budget?: number | null;
  clear_budget?: boolean;
  delivery_address?: string | null;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  has_suspicious_text: boolean;
  matching_safe_dishes_count?: number | null;
  estimated_eta_mins?: number | null;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[] | null;
  price_paise: number;
  price_rupees: number;
  prep_minutes: number;
  rating: number;
  is_available: boolean;
  is_safe_for_user: boolean;
  blocked_reasons: string[];
}

export interface RestaurantSearchResponse {
  city: string;
  total: number;
  limit: number;
  offset: number;
  applied_filters: Record<string, unknown>;
  restaurants: Restaurant[];
  data_trust_notice: string;
}

export interface RestaurantDetailResponse {
  restaurant: Restaurant;
  data_trust_notice: string;
}

export interface MenuResponse {
  restaurant: Restaurant;
  user_constraints: {
    diet: DietType;
    allergens: string[];
    budget_paise: number | null;
    budget_rupees: number | null;
  };
  total_dishes: number;
  dishes: Dish[];
  data_trust_notice: string;
}

export interface PricingOut {
  subtotal_paise: number;
  subtotal_rupees: number;
  tax_rate_percent: number;
  tax_paise: number;
  tax_rupees: number;
  delivery_fee_paise: number;
  delivery_fee_rupees: number;
  grand_total_paise: number;
  grand_total_rupees: number;
  requires_high_value_confirmation: boolean;
}

export interface BudgetOut {
  limit_paise: number | null;
  limit_rupees: number | null;
  remaining_paise: number | null;
  remaining_rupees: number | null;
  overage_paise: number;
  overage_rupees: number;
  within_budget: boolean;
  requires_high_value_confirmation: boolean;
}

export interface CartRestaurantSummary {
  id: string;
  name: string;
  city: string;
  is_open: boolean;
  estimated_delivery_mins: number | null;
}

export interface CartItem {
  item_id: string;
  dish_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[] | null;
  quantity: number;
  unit_price_paise: number;
  unit_price_rupees: number;
  line_total_paise: number;
  line_total_rupees: number;
  is_safe_for_user: boolean;
  blocked_reasons: string[];
}

export interface CartResponse {
  cart_id: string;
  version: number;
  restaurant: CartRestaurantSummary | null;
  items: CartItem[];
  item_count: number;
  pricing: PricingOut;
  budget: BudgetOut;
  is_safe: boolean;
  unsafe_items: Array<{ dish_id?: string; name?: string; reasons?: string[] }>;
  requires_high_value_confirmation: boolean;
}

export interface OrderItemSnapshot {
  dish_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[] | null;
  quantity: number;
  unit_price_paise: number;
  unit_price_rupees: number;
  line_total_paise: number;
  line_total_rupees: number;
}

export interface PreviewOrderResponse {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
    estimated_delivery_mins: number;
  };
  delivery_city: string;
  delivery_address: string | null;
  items: OrderItemSnapshot[];
  pricing: PricingOut;
  budget: BudgetOut;
  within_budget: boolean;
  requires_high_value_confirmation: boolean;
  message: string;
}

export interface TimelineEntry {
  status: string;
  timestamp: string;
}

export interface OrderResponse {
  order_id: string;
  order_number: string;
  restaurant_id: string;
  restaurant_name: string | null;
  status: string;
  stored_status: string;
  can_cancel: boolean;
  estimated_delivery_mins: number;
  subtotal_paise: number;
  subtotal_rupees: number;
  tax_paise: number;
  tax_rupees: number;
  delivery_fee_paise: number;
  delivery_fee_rupees: number;
  grand_total_paise: number;
  grand_total_rupees: number;
  high_value_confirmed: boolean;
  delivery_city: string;
  delivery_address: string | null;
  placed_at: string;
  cancelled_at: string | null;
  cancel_reason: string | null;
  timeline: TimelineEntry[];
  items: OrderItemSnapshot[];
  refund_status?: string | null;
}

export interface OrderListResponse {
  orders: OrderResponse[];
  limit: number;
  offset: number;
}

export interface TrackingRestaurant {
  id: string;
  name: string;
  city: string;
  lat: number;
  lng: number;
}

export interface TrackingDestination {
  city: string;
  address: string | null;
  lat: number;
  lng: number;
  is_city_center_approx: boolean;
}

export interface TrackingPartner {
  name: string;
  vehicle: string;
  lat: number;
  lng: number;
  progress_ratio: number;
  is_simulated: boolean;
  accuracy_m?: number | null;
  heading?: number | null;
  speed_kmh?: number | null;
  updated_at?: string | null;
}

export interface OrderTrackingResponse extends OrderResponse {
  tracking_mode: string;
  disclaimer: string;
  restaurant: TrackingRestaurant;
  destination: TrackingDestination;
  partner: TrackingPartner;
  route_distance_km: number;
  remaining_distance_km: number;
  next_milestone: string | null;
  next_milestone_in_seconds: number | null;
}

export interface ToolTraceEntry {
  tool: string;
  arguments: Record<string, unknown>;
  ok: boolean;
  error_code: string | null;
}

export interface ChatResponse {
  session_id: string;
  reply: string;
  confirmation_step: "none" | "awaiting_confirm" | "awaiting_high_value";
  requires_high_value_confirmation: boolean;
  cards: {
    restaurants?: Restaurant[];
    menu?: { restaurant: Restaurant; dishes: Dish[] };
    cart?: CartResponse;
    preview?: Omit<PreviewOrderResponse, "confirmation_id"> & { confirmation_ready?: boolean };
    order?: OrderResponse;
  };
  tool_trace: ToolTraceEntry[];
  provider: string;
  model: string;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null;
}

export interface ChatSessionSummary {
  session_id: string;
  title: string;
  confirmation_step: string;
  requires_high_value_confirmation: boolean;
  created_at: string;
  updated_at: string;
}

export interface ChatMessageOut {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  tool_calls: ToolTraceEntry[] | null;
  created_at: string;
}

export interface ChatSessionDetailResponse extends ChatSessionSummary {
  messages: ChatMessageOut[];
}

export interface CreatePaymentOrderResponse {
  payment_id: string;
  razorpay_order_id: string;
  razorpay_key_id: string;
  amount_paise: number;
  amount_rupees: number;
  currency: string;
  status: string;
  high_value_confirmed: boolean;
  confirmation_id: string;
  expires_at?: string | null;
  prefill: {
    name: string;
    email: string;
  };
}

export interface VerifyPaymentResponse {
  payment_id: string;
  status: string;
  method?: string | null;
  order: OrderResponse;
  idempotent_replay: boolean;
}

export interface PaymentStatusResponse {
  payment_id: string;
  razorpay_order_id: string;
  razorpay_payment_id?: string | null;
  order_id?: string | null;
  amount_paise: number;
  amount_rupees: number;
  currency: string;
  method?: string | null;
  status: string;
  failure_reason?: string | null;
  created_at: string;
  verified_at?: string | null;
}
