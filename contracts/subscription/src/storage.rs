use soroban_sdk::{contracttype, Address, BytesN, Env, Vec};

// ==================== Version Metadata ====================

/// Semantic version reported by the deployed contract.
pub const CONTRACT_VERSION: &str = "1.0.0";
/// Stable contract name used in deployment metadata.
pub const CONTRACT_NAME: &str = "SorobanPay-SubscriptionProtocol";

/// Current on-chain schema version.  Increment when `SubscriptionData` changes.
pub const CURRENT_SCHEMA_VERSION: u32 = 2;

// ==================== Key helpers ====================

/// Derive the compact 32-byte storage key for a subscription.
///
/// Uses SHA-256 over the concatenation of the subscriber and merchant address
/// bytes, producing a fixed-size `BytesN<32>` that replaces the old
/// `(Address, Address)` tuple key.
///
/// # Key size comparison
/// - Old: ~70 bytes  (two 32-byte Addresses + enum discriminant)
/// - New: 32 bytes   (SHA-256 digest)
///
/// The ~38-byte reduction (~54 %) translates directly to lower ledger write
/// fees on every `subscribe` and `execute_payment` call.
pub fn subscription_key(env: &Env, subscriber: &Address, merchant: &Address) -> BytesN<32> {
    let mut preimage = soroban_sdk::Bytes::new(env);
    preimage.append(&subscriber.to_xdr(env));
    preimage.append(&merchant.to_xdr(env));
    env.crypto().sha256(&preimage)
}

// ==================== Storage & Data Structures ====================

/// Storage keys used by the contract.
#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Subscription(Address, Address),
    TransferProposal(Address, Address),  // (subscriber, from_merchant)
}

    /// Merchant subscription index: maps merchant → Vec<BytesN<32>> of
    /// all hashed subscription keys the merchant is party to.
    /// Enables enumeration ("all subscriptions for merchant X") on-chain.
    MerchantIndex(Address),

    /// On-chain schema version; updated by `migrate(admin)`.
    SchemaVersion,

    /// Designated admin address authorised to call `migrate`.
    Admin,

    /// Pending administrator nominated in a two-step ownership transfer flow (#1602).
    PendingAdmin,

    /// Optional maximum subscription amount for this deployment.
    MaxAmount,

    /// Stored admin configuration.
    AdminConfig,

    /// Stored protocol fee configuration.
    ProtocolFeeConfig,

    /// Active subscriber count per merchant.
    MerchantSubscriberCount(Address),

    /// Pending transfer proposal keyed by sha256(subscriber ++ old_merchant).
    TransferProposal(BytesN<32>),
}

/// Global admin configuration.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminConfig {
    pub admin: Address,
    pub max_amount: i128,
}

/// Global protocol fee configuration.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtocolFeeConfig {
    pub fee_bps: u32,
    pub fee_collector: Address,
}

/// Pending proposal to transfer a subscription to a new merchant.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TransferProposal {
    pub new_merchant: Address,
    pub expires_at:   u64,
}

/// Persistent progress marker for bounded schema migrations.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MigrationProgress {
    /// Current execution state.
    pub status: MigrationStatus,
    /// Total number of records successfully validated and migrated.
    pub processed_records: u32,
    /// Total target records registered for this migration cycle.
    pub total_records: u32,
    /// Cursor index representing the next record to process in the input batch.
    pub batch_cursor: u32,
    /// Index in the current batch where an error occurred, if paused.
    pub failed_record_index: Option<u32>,
    /// Stable error code that caused the migration to pause.
    pub last_error_code: Option<u32>,
}

/// Maximum number of records that can be migrated in a single bounded invocation.
pub const MAX_MIGRATION_STEP: u32 = 50;

/// Persistent on-chain record for a subscription.
///
/// ## Schema versioning
///
/// The `ver` field starts at 1 for all new entries written by this version of the
/// contract. Future migrations can inspect `ver` to decide whether to transform an
/// entry before using it.
///
/// ## Backward compatibility
///
/// `grace_period`, `paused_until`, and `overdue_since` are `Option` fields so that
/// old entries written without these fields (ver 0 / missing) deserialise correctly
/// as `None`. Use the provided getter methods instead of direct field access to
/// ensure default values are applied consistently.
#[contracttype]
#[derive(Clone, Debug)]
pub struct SubscriptionData {
    /// SEP-41 token contract address
    pub token: Address,
    /// Payment amount per interval (strictly positive, <= MAX_AMOUNT)
    pub amount: i128,
    /// Seconds between payments  [86_400, 31_536_000]
    pub interval: u64,
    /// Unix timestamp of the next valid payment window
    pub next_payment: u64,
    /// True when subscription payments are suspended
    pub is_paused: bool,
    /// Grace-period duration in seconds, if configured for this subscription.
    pub grace_period: Option<u64>,
    /// Timestamp until which payments are paused.
    pub paused_until: Option<u64>,
    /// Timestamp when the subscription first became overdue.
    pub overdue_since: Option<u64>,
    /// Monotonically increasing sequence number for successful payments.
    pub payment_nonce: u32,
}

/// Status code describing eligibility of an item in a batch payment preview.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum BatchItemEligibility {
    Eligible = 0,
    NoActiveSubscription = 1,
    PaymentNotDue = 2,
    SubscriptionPaused = 3,
    InsufficientAllowance = 4,
    InsufficientBalance = 5,
    DuplicateInBatch = 6,
}

/// Outcome mapping for a single item in a batch payment preview.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchPreviewItem {
    pub subscriber: Address,
    pub eligible: bool,
    pub reason: BatchItemEligibility,
    pub amount: i128,
}

/// Subscription layout stored before schema version 2.
#[contracttype]
#[derive(Clone, Debug)]
pub struct LegacySubscriptionData {
    /// SEP-41 token contract address used by the subscription.
    pub token: Address,
    /// Payment amount per interval in token base units.
    pub amount: i128,
    /// Seconds between payments.
    pub interval: u64,
    /// Unix timestamp at which the next payment becomes due.
    pub next_payment: u64,
    /// Whether payment collection is suspended.
    pub is_paused: bool,
}

impl SubscriptionData {
    /// Return the configured grace period in seconds, or zero when absent.
    pub fn grace_period_secs(&self) -> u64 {
        self.grace_period.unwrap_or(0)
    }

    /// Return the scheduled pause end timestamp, or zero when no end is set.
    pub fn paused_until_ts(&self) -> u64 {
        self.paused_until.unwrap_or(0)
    }

    /// Return the timestamp when the subscription became overdue, or zero if current.
    pub fn overdue_since_ts(&self) -> u64 {
        self.overdue_since.unwrap_or(0)
    }

    /// Return whether the subscription is paused at `now`.
    ///
    /// An explicit pause flag always pauses the subscription. A scheduled pause
    /// also applies while `now` is earlier than its end timestamp.
    pub fn is_paused(&self, now: u64) -> bool {
        self.is_paused || self.paused_until.map(|until| until > now).unwrap_or(false)
    }
}

/// Safe upper bound for a single subscription payment amount (1 × 10¹⁸ stroops).
pub const MAX_AMOUNT: i128 = 1_000_000_000_000_000_000; // 1e18

/// Minimum storage TTL, approximately 30 days at a five-second ledger close time.
pub const MIN_TTL_LEDGERS: u32 = 30 * 24 * 60 * 60 / 5;

/// Maximum storage TTL, approximately 365 days at a five-second ledger close time.
pub const MAX_TTL_LEDGERS: u32 = 365 * 24 * 60 * 60 / 5;

/// Upper bound on the protocol fee basis points (500 bps = 5.00%).
pub const MAX_FEE_BPS: u32 = 500;

/// Global administrator configuration.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminConfig {
    /// Privileged address permitted to invoke administration and migration entry points.
    pub admin: Address,
    /// Per-contract ceiling on `SubscriptionData.amount` in token base units.
    pub max_amount: i128,
}

/// Protocol fee configuration.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtocolFeeConfig {
    /// Protocol fee basis points (0 to MAX_FEE_BPS).
    pub fee_bps: u32,
    /// Destination address for collected protocol fees.
    pub fee_collector: Address,
}

// ─── AdminConfig helpers ──────────────────────────────────────────────────────

/// Load the admin config from instance storage; returns None if uninitialized.
pub fn get_admin_config(env: &Env) -> Option<AdminConfig> {
    env.storage().instance().get(&DataKey::AdminConfig)
}

/// Persist the admin config to instance storage.
pub fn set_admin_config(env: &Env, config: AdminConfig) {
    env.storage().instance().set(&DataKey::AdminConfig, &config);
}

// ─── ProtocolFeeConfig helpers ────────────────────────────────────────────────

/// Load protocol fee configuration from instance storage, if set.
pub fn get_protocol_fee_config(env: &Env) -> Option<ProtocolFeeConfig> {
    env.storage().instance().get(&DataKey::ProtocolFeeConfig)
}

/// Persist protocol fee configuration to instance storage.
pub fn set_protocol_fee_config(env: &Env, config: ProtocolFeeConfig) {
    env.storage().instance().set(&DataKey::ProtocolFeeConfig, &config);
}

// ─── MerchantSubscriberCount helpers ─────────────────────────────────────────

/// Return the current active-subscriber count for a merchant (0 if never set).
pub fn get_subscriber_count(env: &Env, merchant: &Address) -> u32 {
    env.storage()
        .persistent()
        .get(&DataKey::MerchantSubscriberCount(merchant.clone()))
        .unwrap_or(0u32)
}

/// Persist the active-subscriber count for a merchant and extend its TTL.
pub fn set_subscriber_count(env: &Env, merchant: &Address, count: u32) {
    env.storage()
        .persistent()
        .set(&DataKey::MerchantSubscriberCount(merchant.clone()), &count);
    env.storage()
        .persistent()
        .extend_ttl(
            &DataKey::MerchantSubscriberCount(merchant.clone()),
            MIN_TTL_LEDGERS,
            MAX_TTL_LEDGERS,
        );
}

// ─── Migration progress helpers (#1613) ──────────────────────────────────────

/// Load current migration progress marker from instance storage.
/// Returns an `Idle` state if no migration progress has been recorded.
pub fn get_migration_progress(env: &Env) -> MigrationProgress {
    env.storage()
        .instance()
        .get(&DataKey::MigrationProgress)
        .unwrap_or(MigrationProgress {
            status: MigrationStatus::Idle,
            processed_records: 0,
            total_records: 0,
            batch_cursor: 0,
            failed_record_index: None,
            last_error_code: None,
        })
}

/// Persist migration progress marker to instance storage.
pub fn set_migration_progress(env: &Env, progress: &MigrationProgress) {
    env.storage().instance().set(&DataKey::MigrationProgress, progress);
}

/// Clear migration progress marker from instance storage.
pub fn clear_migration_progress(env: &Env) {
    env.storage().instance().remove(&DataKey::MigrationProgress);
}
