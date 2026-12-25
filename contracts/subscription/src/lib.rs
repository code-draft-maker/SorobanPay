#![no_std]

mod error;
mod events;
mod storage;

#[cfg(test)]
mod config_invariants_tests;

use soroban_sdk::{contract, contractimpl, symbol_short, token, Address, BytesN, Env, Vec};

use crate::error::ContractError;
use crate::storage::{
    get_protocol_fee_config, has_execution_marker, set_protocol_fee_config, subscription_key,
    write_execution_marker, DataKey, ProtocolFeeConfig, SubscriptionData, TransferProposal,
    CONTRACT_VERSION, CURRENT_SCHEMA_VERSION, MAX_AMOUNT, MAX_FEE_BPS, MAX_TTL_LEDGERS,
    MIN_TTL_LEDGERS,
};

pub use crate::storage::{AdminConfig, ProtocolFeeConfig};

/// Maximum number of subscribers allowed in a single `batch_execute_payment` call.
pub const BATCH_MAX_SIZE: u32 = 50;
/// Hard upper bound for a merchant's on-chain index and roster storage.
pub const MAX_MERCHANT_SUBSCRIPTIONS: u32 = 1_000;

// ─── Internal helpers ─────────────────────────────────────────────────────────

#[inline]
fn ledger_timestamp(env: &Env) -> Result<u64, ContractError> {
    let ts = env.ledger().timestamp();
    if ts == 0 {
        return Err(ContractError::InvalidTimestamp);
    }
    Ok(ts)
}

#[inline]
fn checked_next_payment(ts: u64, interval: u64) -> Result<u64, ContractError> {
    ts.checked_add(interval)
        .ok_or(ContractError::InvalidTimestamp)
}

/// Validate that a schedule interval or next payment time does not exceed the maximum supported horizon
/// relative to current ledger time, and that arithmetic does not overflow (#1607).
#[inline]
fn validate_schedule_horizon(
    now: u64,
    interval: u64,
    max_horizon: u64,
) -> Result<u64, ContractError> {
    if interval > max_horizon {
        return Err(ContractError::ScheduleHorizonExceeded);
    }
    let next_payment = now
        .checked_add(interval)
        .ok_or(ContractError::InvalidTimestamp)?;
    let max_allowed = now
        .checked_add(max_horizon)
        .ok_or(ContractError::InvalidTimestamp)?;
    if next_payment > max_allowed {
        return Err(ContractError::ScheduleHorizonExceeded);
    }
    Ok(next_payment)
}

/// Enforce the time-lock for a single subscription entry.
///
/// # Exact due-time semantics
///
/// A payment is due when `now >= next_payment` — meaning the ledger timestamp has
/// **reached or passed** the scheduled due instant. The condition checked here is
/// its complement: `now < next_payment` → still early → reject.
///
/// ```text
/// Timeline:
///
///   subscribe()          next_payment          next_payment + interval
///       │                     │                        │
///   ────┼─────────────────────┼────────────────────────┼──▶  time
///       │                     │                        │
///       │◄── PaymentNotDue ──►│◄── payment allowed ───►│
///                             │
///                          now == next_payment  →  OK (inclusive boundary)
///                          now  < next_payment  →  PaymentNotDue
///                          now  > next_payment  →  OK (past due, merchant collects late)
/// ```
///
/// The boundary is **inclusive**: `now == next_payment` is treated as on-time,
/// not early. This is important for billing systems that schedule execution at
/// precisely the due timestamp.
///
/// # Why not strict equality (`now == next_payment`)?
///
/// Requiring exact equality would create a one-ledger window during which payment
/// is collectable (roughly 5 seconds at mainnet close times). Any network latency
/// or scheduling drift would cause the merchant's call to land one ledger late and
/// be permanently rejected. The `>=` condition avoids this operational fragility:
/// a missed-cycle payment remains collectable indefinitely until the next call to
/// `execute_payment`, at which point `next_payment` advances by one interval.
///
/// # Returns
/// `Err(ContractError::PaymentNotDue)` if `now < next_payment`.
/// `Ok(())` if `now >= next_payment`.
#[inline]
fn assert_payment_due(now: u64, next_payment: u64) -> Result<(), ContractError> {
    // Payment is due when now >= next_payment.
    // Equivalently: reject when now < next_payment (payment window has not opened yet).
    if now < next_payment {
        return Err(ContractError::PaymentNotDue);
    }
    Ok(())
}

/// Add a hashed key to a merchant's subscription index.
///
/// The index stores `Vec<BytesN<32>>` under `DataKey::MerchantIndex(merchant)`.
/// On subscribe we append; on cancel we remove. This allows on-chain enumeration
/// of all subscriptions for a given merchant.
///
/// Uses **persistent** storage (with TTL extension) so the index survives across
/// ledger windows and is not silently evicted by the host.
fn index_add(env: &Env, merchant: &Address, hash: BytesN<32>) {
    let idx_key = DataKey::MerchantIndex(merchant.clone());
    let mut index: Vec<BytesN<32>> = env
        .storage()
        .persistent()
        .get(&idx_key)
        .unwrap_or_else(|| Vec::new(env));
    index.push_back(hash);
    env.storage().persistent().set(&idx_key, &index);
    env.storage()
        .persistent()
        .extend_ttl(&idx_key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);
}

/// Remove a hashed key from a merchant's subscription index.
///
/// When the last subscription is removed, the index entry itself is deleted from
/// persistent storage to avoid leaving a stale empty-vec key on the ledger.
fn index_remove(env: &Env, merchant: &Address, hash: &BytesN<32>) {
    let idx_key = DataKey::MerchantIndex(merchant.clone());
    let index: Vec<BytesN<32>> = match env.storage().persistent().get(&idx_key) {
        Some(v) => v,
        None => return,
    };
    // Rebuild without the removed entry.
    let mut updated: Vec<BytesN<32>> = Vec::new(env);
    for entry in index.iter() {
        if &entry != hash {
            updated.push_back(entry);
        }
    }
    if updated.is_empty() {
        // Compaction: remove the index entry entirely rather than storing an
        // empty vec, avoiding a stale zero-length key in persistent storage.
        env.storage().persistent().remove(&idx_key);
    } else {
        env.storage().persistent().set(&idx_key, &updated);
        env.storage()
            .persistent()
            .extend_ttl(&idx_key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);
    }
}

/// Add a subscriber address to the merchant's subscriber roster.
///
/// The roster is stored under `DataKey::MerchantSubscribers(merchant)` in
/// persistent storage and enables `get_merchant_subscriptions` to return full
/// `SubscriptionData` without reversing compact sha-256 keys.
fn roster_add(env: &Env, merchant: &Address, subscriber: &Address) {
    let roster_key = DataKey::MerchantSubscribers(merchant.clone());
    let mut roster: Vec<Address> = env
        .storage()
        .persistent()
        .get(&roster_key)
        .unwrap_or_else(|| Vec::new(env));
    // Avoid duplicates (re-subscribe by same pair updates in place).
    for existing in roster.iter() {
        if &existing == subscriber {
            return;
        }
    }
    roster.push_back(subscriber.clone());
    env.storage().persistent().set(&roster_key, &roster);
    env.storage()
        .persistent()
        .extend_ttl(&roster_key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);
}

/// Remove a subscriber address from the merchant's subscriber roster.
///
/// When the last subscriber is removed, the roster entry itself is deleted to
/// avoid leaving a stale empty key in persistent storage.
fn roster_remove(env: &Env, merchant: &Address, subscriber: &Address) {
    let roster_key = DataKey::MerchantSubscribers(merchant.clone());
    let roster: Vec<Address> = match env.storage().persistent().get(&roster_key) {
        Some(v) => v,
        None => return,
    };
    let mut updated: Vec<Address> = Vec::new(env);
    for entry in roster.iter() {
        if &entry != subscriber {
            updated.push_back(entry);
        }
    }
    if updated.is_empty() {
        env.storage().persistent().remove(&roster_key);
    } else {
        env.storage().persistent().set(&roster_key, &updated);
        env.storage()
            .persistent()
            .extend_ttl(&roster_key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);
    }
}

// ─── Contract ─────────────────────────────────────────────────────────────────

/// Validate protocol configuration invariants centrally before any configuration state is written.
///
/// Invariants enforced:
/// 1. `admin`: must not be the contract's own address (`InvalidConfig`).
/// 2. `max_amount`: if specified, must satisfy `0 < max_amount <= MAX_AMOUNT` (`AmountMustBePositive` / `AmountTooLarge`).
/// 3. `fee_config`: if specified:
///    - `fee_bps <= MAX_FEE_BPS` (`FeeBpsTooHigh`).
///    - `fee_collector`: must not be the contract's own address (`InvalidConfig`).
pub fn validate_protocol_config_invariants(
    env: &Env,
    admin: &Address,
    max_amount: Option<i128>,
    fee_config: Option<&ProtocolFeeConfig>,
) -> Result<(), ContractError> {
    if admin == &env.current_contract_address() {
        return Err(ContractError::InvalidConfig);
    }

    if let Some(amt) = max_amount {
        if amt <= 0 {
            return Err(ContractError::AmountMustBePositive);
        }
        if amt > MAX_AMOUNT {
            return Err(ContractError::AmountTooLarge);
        }
    }

    if let Some(fee) = fee_config {
        if fee.fee_bps > MAX_FEE_BPS {
            return Err(ContractError::FeeBpsTooHigh);
        }
        if fee.fee_collector == env.current_contract_address() {
            return Err(ContractError::InvalidConfig);
        }
    }

    Ok(())
}

#[contract]
pub struct SubscriptionProtocol;

#[contractimpl]
impl SubscriptionProtocol {
    // =========================================================================
    // Admin / Versioning
    // =========================================================================

    /// Initialise the contract by storing the admin address and initial schema version.
    ///
    /// Must be called once after deployment; subsequent calls panic. No address
    /// authorization is required because the contract has no administrator yet.
    ///
    /// # Parameters
    /// - `admin`: Address that will administer schema migration and configuration.
    ///
    /// # Returns
    /// Nothing. Panics if the contract has already been initialized.
    pub fn initialize(env: Env, admin: Address) {
        if admin == env.current_contract_address() {
            panic!("contract address cannot administer itself");
        }
        if env.storage().instance().has(&DataKey::Admin) {
            panic!("already initialized");
        }
        if validate_protocol_config_invariants(&env, &admin, Some(MAX_AMOUNT), None).is_err() {
            panic!("invalid configuration");
        }
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&DataKey::SchemaVersion, &CURRENT_SCHEMA_VERSION);
        env.storage().instance().set(
            &DataKey::AdminConfig,
            &AdminConfig {
                admin,
                max_amount: MAX_AMOUNT,
            },
        );
    }

    /// Compatibility alias for [`initialize`].
    ///
    /// # Parameters
    /// - `admin`: Address to store as the contract administrator.
    ///
    /// # Authorization
    /// No authorization is required before initialization.
    ///
    /// # Returns
    /// Nothing. Panics if the contract has already been initialized.
    pub fn init(env: Env, admin: Address) {
        Self::initialize(env, admin)
    }

    /// Read the administrator and amount limit configuration.
    ///
    /// # Returns
    /// The stored [`AdminConfig`].
    ///
    /// # Errors
    /// - `ContractError::NotInitialized` — configuration has not been stored.
    ///
    /// No authorization is required.
    pub fn get_config(env: Env) -> Result<AdminConfig, ContractError> {
        env.storage()
            .instance()
            .get(&DataKey::AdminConfig)
            .ok_or(ContractError::NotInitialized)
    }

    /// Schedule a token permission update at least 24 hours ahead. Only the
    /// initialized administrator may schedule; one pending update is allowed
    /// per token until it is activated or cancelled.
    pub fn schedule_token_allowlist_change(
        env: Env,
        admin: Address,
        token: Address,
        allowed: bool,
        activates_at: u64,
    ) -> Result<(), ContractError> {
        admin.require_auth();
        let stored_admin: Address = env.storage().instance().get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        if admin != stored_admin {
            return Err(ContractError::NotAdmin);
        }
        let earliest = env.ledger().timestamp().checked_add(TOKEN_ALLOWLIST_DELAY_SECONDS)
            .ok_or(ContractError::InvalidTimestamp)?;
        if activates_at < earliest {
            return Err(ContractError::TokenChangeDelayTooShort);
        }
        let key = DataKey::PendingTokenAllowlistChange(token);
        if env.storage().instance().has(&key) {
            return Err(ContractError::TokenChangeAlreadyPending);
        }
        env.storage().instance().set(&key, &PendingTokenAllowlistChange {
            allowed,
            activates_at,
            proposed_by: admin,
        });
        Ok(())
    }

    /// Return a pending proposal without requiring authorization.
    pub fn get_pending_token_allowlist_change(
        env: Env,
        token: Address,
    ) -> Option<PendingTokenAllowlistChange> {
        env.storage().instance().get(&DataKey::PendingTokenAllowlistChange(token))
    }

    /// Cancel a pending proposal. Only the initialized administrator may cancel.
    pub fn cancel_token_allowlist_change(
        env: Env,
        admin: Address,
        token: Address,
    ) -> Result<(), ContractError> {
        admin.require_auth();
        let stored_admin: Address = env.storage().instance().get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        if admin != stored_admin {
            return Err(ContractError::NotAdmin);
        }
        let key = DataKey::PendingTokenAllowlistChange(token);
        if !env.storage().instance().has(&key) {
            return Err(ContractError::NoPendingTokenChange);
        }
        env.storage().instance().remove(&key);
        Ok(())
    }

    /// Apply a pending proposal permissionlessly at the inclusive boundary
    /// `ledger_timestamp >= activates_at`.
    pub fn activate_token_allowlist_change(env: Env, token: Address) -> Result<(), ContractError> {
        let key = DataKey::PendingTokenAllowlistChange(token.clone());
        let pending: PendingTokenAllowlistChange = env.storage().instance().get(&key)
            .ok_or(ContractError::NoPendingTokenChange)?;
        if env.ledger().timestamp() < pending.activates_at {
            return Err(ContractError::TokenChangeNotReady);
        }
        env.storage().instance().set(&DataKey::TokenAllowlistEnabled, &true);
        let active_key = DataKey::TokenAllowed(token);
        if pending.allowed {
            env.storage().instance().set(&active_key, &true);
        } else {
            env.storage().instance().remove(&active_key);
        }
        env.storage().instance().remove(&key);
        Ok(())
    }

    /// Return current effective permission. Before allowlist enablement the
    /// contract remains open for backward compatibility.
    pub fn is_token_allowed(env: Env, token: Address) -> bool {
        let enabled: bool = env.storage().instance()
            .get(&DataKey::TokenAllowlistEnabled).unwrap_or(false);
        !enabled || env.storage().instance()
            .get::<_, bool>(&DataKey::TokenAllowed(token)).unwrap_or(false)
    }

    /// Change the maximum amount accepted by `subscribe`.
    ///
    /// # Parameters
    /// - `admin`: Stored administrator; must authorize this invocation.
    /// - `new_max`: New limit in token base units; must be in `1..=MAX_AMOUNT`.
    ///
    /// # Returns
    /// `Ok(())` after the limit is stored.
    ///
    /// # Errors
    /// - `ContractError::AmountTooLarge` — `new_max` is outside the valid range.
    /// - `ContractError::AmountMustBePositive` — `new_max <= 0`.
    /// - `ContractError::NotInitialized` — configuration has not been stored.
    /// - `ContractError::NotAdmin` — `admin` is not the stored administrator.
    pub fn set_max_amount(env: Env, admin: Address, new_max: i128) -> Result<(), ContractError> {
        admin.require_auth();
        let config: AdminConfig = Self::get_config(env.clone())?;
        if config.admin != admin { return Err(ContractError::NotAdmin); }

        // Centralized invariant validation applies atomically before writing state
        validate_protocol_config_invariants(&env, &admin, Some(new_max), None)?;

        let mut updated = config;
        updated.max_amount = new_max;
        env.storage().instance().set(&DataKey::AdminConfig, &updated);
        Ok(())
    }

    /// Update the administrator address, enforcing non-contract invariants.
    pub fn set_admin(env: Env, admin: Address, new_admin: Address) -> Result<(), ContractError> {
        admin.require_auth();

        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        if admin != stored_admin {
            return Err(ContractError::NotAdmin);
        }

        validate_protocol_config_invariants(&env, &new_admin, None, None)?;

        let mut config: AdminConfig = Self::get_config(env.clone())?;
        config.admin = new_admin.clone();
        env.storage().instance().set(&DataKey::Admin, &new_admin);
        env.storage().instance().set(&DataKey::AdminConfig, &config);
        Ok(())
    }

    /// Atomically update protocol configuration parameters, enforcing all invariants.
    pub fn update_protocol_config(
        env: Env,
        admin: Address,
        new_admin: Option<Address>,
        new_max_amount: Option<i128>,
        new_fee_config: Option<ProtocolFeeConfig>,
    ) -> Result<(), ContractError> {
        admin.require_auth();

        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        if admin != stored_admin {
            return Err(ContractError::NotAdmin);
        }

        let target_admin = new_admin.as_ref().unwrap_or(&admin);
        validate_protocol_config_invariants(
            &env,
            target_admin,
            new_max_amount,
            new_fee_config.as_ref(),
        )?;

        let mut config: AdminConfig = Self::get_config(env.clone())?;
        if let Some(na) = new_admin {
            config.admin = na.clone();
            env.storage().instance().set(&DataKey::Admin, &na);
        }
        if let Some(nma) = new_max_amount {
            config.max_amount = nma;
        }
        env.storage().instance().set(&DataKey::AdminConfig, &config);

        if let Some(fc) = new_fee_config {
            set_protocol_fee_config(&env, fc);
        }

        Ok(())
    }

    /// Transfer administrator authority. This configuration action remains available
    /// while any individual subscription is paused; no global contract pause exists.
    pub fn transfer_admin(env: Env, current_admin: Address, new_admin: Address) -> Result<(), ContractError> {
        current_admin.require_auth();
        if new_admin == current_admin { return Err(ContractError::NotAdmin); }
        let stored: Address = env.storage().instance().get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        if stored != current_admin { return Err(ContractError::NotAdmin); }
        let mut config: AdminConfig = Self::get_config(env.clone())?;
        config.admin = new_admin.clone();
        env.storage().instance().set(&DataKey::Admin, &new_admin);
        env.storage().instance().set(&DataKey::AdminConfig, &config);
        Ok(())
    }

    /// Return the contract semantic version string (for example, `"1.0.0"`).
    ///
    /// # Returns
    /// The deployed contract version string.
    ///
    /// No authorization is required.
    pub fn get_version(env: Env) -> soroban_sdk::String {
        soroban_sdk::String::from_str(&env, CONTRACT_VERSION)
    }

    /// Return the on-chain schema version.
    ///
    /// # Returns
    /// The stored schema version, or zero if the version has not been stored.
    /// No authorization is required.
    pub fn get_schema_version(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::SchemaVersion)
            .unwrap_or(0_u32)
    }

    /// Set the on-chain schema version to `CURRENT_SCHEMA_VERSION`.
    ///
    /// # Parameters
    /// - `admin`: Stored administrator; must authorize this invocation.
    ///
    /// # Returns
    /// `Ok(())` after updating the version and emitting the migration event.
    ///
    /// # Errors
    /// - `ContractError::NotInitialized` — no administrator has been stored.
    /// - `ContractError::NotAdmin` — `admin` is not the stored administrator.
    /// - `ContractError::AlreadyMigrated` — the schema is already current.
    pub fn migrate(env: Env, admin: Address) -> Result<(), ContractError> {
        admin.require_auth();

        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        if admin != stored_admin {
            return Err(ContractError::NotAdmin);
        }
        if stored_admin == env.current_contract_address() {
            return Err(ContractError::InvalidProtocolAddress);
        }

        let current_version: u32 = env
            .storage()
            .instance()
            .get(&DataKey::SchemaVersion)
            .unwrap_or(0_u32);

        if current_version >= CURRENT_SCHEMA_VERSION {
            return Err(ContractError::AlreadyMigrated);
        }

        env.storage()
            .instance()
            .set(&DataKey::SchemaVersion, &CURRENT_SCHEMA_VERSION);

        events::emit_contract_migrated(&env, &admin, CURRENT_SCHEMA_VERSION);

        Ok(())
    }

    /// Execute bounded, resumable schema migration over a collection of subscription records.
    ///
    /// # Parameters
    /// - `admin`: Stored administrator; must authorize invocation.
    /// - `records`: Vector of (subscriber, merchant) subscription identifiers to migrate.
    /// - `max_step`: Maximum number of records to process in this single invocation (<= 50).
    ///
    /// # Returns
    /// Current `MigrationProgress` representing the state after executing this bounded step.
    ///
    /// # Errors
    /// - `ContractError::NotInitialized` — admin not set.
    /// - `ContractError::NotAdmin` — caller is not stored admin.
    /// - `ContractError::MigrationStepTooLarge` — `max_step == 0` or `max_step > MAX_MIGRATION_STEP`.
    /// - `ContractError::MigrationAlreadyCompleted` — migration status is already Completed.
    /// - `ContractError::InvalidLegacyRecord` — encountered corrupted/invalid legacy record;
    ///   halts execution, records progress marker with failed record index, and makes NO partial per-record writes.
    pub fn migrate_records_bounded(
        env: Env,
        admin: Address,
        records: Vec<(Address, Address)>,
        max_step: u32,
    ) -> Result<MigrationProgress, ContractError> {
        admin.require_auth();

        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        if admin != stored_admin {
            return Err(ContractError::NotAdmin);
        }

        if max_step == 0 || max_step > MAX_MIGRATION_STEP {
            return Err(ContractError::MigrationStepTooLarge);
        }

        let mut progress = get_stored_migration_progress(&env);
        let total_input = records.len();

        if progress.status == MigrationStatus::Idle {
            progress.status = MigrationStatus::InProgress;
            progress.total_records = total_input;
            progress.batch_cursor = 0;
            progress.processed_records = 0;
            progress.failed_record_index = None;
            progress.last_error_code = None;
        } else if progress.status == MigrationStatus::Completed {
            return Err(ContractError::MigrationAlreadyCompleted);
        } else if progress.status == MigrationStatus::Paused {
            progress.status = MigrationStatus::InProgress;
            progress.failed_record_index = None;
            progress.last_error_code = None;
        }

        let start_cursor = progress.batch_cursor;
        let end_cursor = core::cmp::min(start_cursor + max_step, records.len());

        for i in start_cursor..end_cursor {
            let (subscriber, merchant) = records.get(i).unwrap();
            let hash = subscription_key(&env, &subscriber, &merchant);
            let key = DataKey::Subscription(hash);

            if let Some(sub_data) = env.storage().persistent().get::<DataKey, SubscriptionData>(&key) {
                // Strict validation: invalid records report stable error without partial writes
                if sub_data.amount <= 0
                    || sub_data.amount > MAX_AMOUNT
                    || sub_data.interval < 86_400
                    || sub_data.interval > 31_536_000
                    || sub_data.token == env.current_contract_address()
                    || subscriber == merchant
                {
                    progress.status = MigrationStatus::Paused;
                    progress.failed_record_index = Some(i);
                    progress.last_error_code = Some(ContractError::InvalidLegacyRecord as u32);
                    set_migration_progress(&env, &progress);
                    events::emit_migration_interrupted(
                        &env,
                        &admin,
                        i,
                        ContractError::InvalidLegacyRecord as u32,
                    );
                    return Err(ContractError::InvalidLegacyRecord);
                }

                // Idempotent: record is valid; refresh storage TTL
                env.storage()
                    .persistent()
                    .extend_ttl(&key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);
            } else {
                // Record does not exist or unreadable: stop safely
                progress.status = MigrationStatus::Paused;
                progress.failed_record_index = Some(i);
                progress.last_error_code = Some(ContractError::InvalidLegacyRecord as u32);
                set_migration_progress(&env, &progress);
                events::emit_migration_interrupted(
                    &env,
                    &admin,
                    i,
                    ContractError::InvalidLegacyRecord as u32,
                );
                return Err(ContractError::InvalidLegacyRecord);
            }

            progress.processed_records += 1;
            progress.batch_cursor += 1;
        }

        if progress.batch_cursor >= records.len() {
            progress.status = MigrationStatus::Completed;
            env.storage()
                .instance()
                .set(&DataKey::SchemaVersion, &CURRENT_SCHEMA_VERSION);
            events::emit_contract_migrated(&env, &admin, CURRENT_SCHEMA_VERSION);
        } else {
            events::emit_migration_step_completed(
                &env,
                &admin,
                progress.processed_records,
                progress.batch_cursor,
            );
        }

        set_migration_progress(&env, &progress);
        Ok(progress)
    }

    /// Read the current migration progress marker.
    pub fn get_migration_progress(env: Env) -> MigrationProgress {
        get_stored_migration_progress(&env)
    }

    /// Reset migration progress state to `Idle`.
    ///
    /// Requires admin authorization. Useful for operator recovery after correcting
    /// corrupt legacy inputs.
    pub fn reset_migration(env: Env, admin: Address) -> Result<(), ContractError> {
        admin.require_auth();

        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        if admin != stored_admin {
            return Err(ContractError::NotAdmin);
        }

        crate::storage::clear_migration_progress(&env);
        Ok(())
    }

    // =========================================================================
    // Two-Step Admin Ownership Transfer (#1602)
    // =========================================================================

    /// Returns the current contract administrator address.
    pub fn get_admin(env: Env) -> Result<Address, ContractError> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)
    }

    /// Returns the pending administrator address, if an ownership transfer is in progress.
    pub fn get_pending_admin(env: Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::PendingAdmin)
    }

    /// Propose a new administrator for two-step ownership transfer.
    ///
    /// Requires authorization from the current administrator.
    /// Emits `admin_propose` event.
    pub fn propose_admin(
        env: Env,
        admin: Address,
        new_admin: Address,
    ) -> Result<(), ContractError> {
        admin.require_auth();

        let current_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        if admin != current_admin {
            return Err(ContractError::NotAdmin);
        }

        if admin == new_admin {
            return Err(ContractError::InvalidAdminCandidate);
        }

        env.storage()
            .instance()
            .set(&DataKey::PendingAdmin, &new_admin);

        events::emit_propose_admin(&env, &admin, &new_admin);
        Ok(())
    }

    /// Accept the nominated administrator role.
    ///
    /// Requires authorization from the proposed pending administrator.
    /// Emits `admin_accept` event.
    pub fn accept_admin(env: Env, new_admin: Address) -> Result<(), ContractError> {
        new_admin.require_auth();

        let pending_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::PendingAdmin)
            .ok_or(ContractError::NoPendingAdmin)?;

        if new_admin != pending_admin {
            return Err(ContractError::Unauthorized);
        }

        let old_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        env.storage().instance().set(&DataKey::Admin, &new_admin);
        env.storage().instance().remove(&DataKey::PendingAdmin);

        events::emit_accept_admin(&env, &old_admin, &new_admin);
        Ok(())
    }

    /// Cancel a pending administrator transfer.
    ///
    /// Requires authorization from the current administrator.
    /// Emits `admin_cancel` event.
    pub fn cancel_admin_transfer(env: Env, admin: Address) -> Result<(), ContractError> {
        admin.require_auth();

        let current_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        if admin != current_admin {
            return Err(ContractError::NotAdmin);
        }

        let pending_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::PendingAdmin)
            .ok_or(ContractError::NoPendingAdmin)?;

        env.storage().instance().remove(&DataKey::PendingAdmin);

        events::emit_cancel_admin_transfer(&env, &admin, &pending_admin);
        Ok(())
    }

    // =========================================================================
    // Protocol fee configuration
    // =========================================================================

    /// Configure the protocol fee.
    ///
    /// Requires admin auth.  Sets the basis-points rate and the address that
    /// will receive the fee portion on every `execute_payment` call.
    ///
    /// # Parameters
    /// - `admin`:         The initialised admin address.
    /// - `fee_bps`:       Fee in basis points.  `0` disables the fee.
    ///                    Must be ≤ [`MAX_FEE_BPS`] (500 = 5 %).
    /// - `fee_collector`: Address that receives the protocol fee.
    ///
    /// # Returns
    /// `Ok(())` after the fee configuration is stored.
    ///
    /// # Errors
    /// - `ContractError::NotInitialized` — `initialize` has not been called.
    /// - `ContractError::NotAdmin`       — caller is not the stored admin.
    /// - `ContractError::FeeBpsTooHigh`  — `fee_bps > 500`.
    pub fn set_protocol_fee(
        env: Env,
        admin: Address,
        fee_bps: u32,
        fee_collector: Address,
    ) -> Result<(), ContractError> {
        admin.require_auth();

        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        if admin != stored_admin {
            return Err(ContractError::NotAdmin);
        }

        let fee_cfg = ProtocolFeeConfig { fee_bps, fee_collector };
        validate_protocol_config_invariants(&env, &admin, None, Some(&fee_cfg))?;

        set_protocol_fee_config(&env, fee_cfg);

        Ok(())
    }

    /// Return the current protocol fee configuration, or `None` if not set.
    ///
    /// Read-only; no authorization required.
    pub fn get_protocol_fee(env: Env) -> Option<ProtocolFeeConfig> {
        get_protocol_fee_config(&env)
    }

    /// Submit a proposed protocol fee configuration (#1611).
    ///
    /// The proposed values are validated at submission time. The existing protocol
    /// fee configuration and active payment behavior remain completely unchanged
    /// until the proposal is explicitly activated via [`activate_protocol_fee`].
    ///
    /// If an unactivated proposal already exists, this call replaces it with the
    /// new validated parameters.
    pub fn propose_protocol_fee(
        env: Env,
        admin: Address,
        fee_bps: u32,
        fee_collector: Address,
        activation_time: u64,
    ) -> Result<(), ContractError> {
        admin.require_auth();

        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        if admin != stored_admin {
            return Err(ContractError::NotAdmin);
        }

        if fee_bps > MAX_FEE_BPS {
            return Err(ContractError::FeeBpsTooHigh);
        }

        let now = ledger_timestamp(&env)?;
        if activation_time < now {
            return Err(ContractError::InvalidActivationTime);
        }

        let is_replacement = get_proposed_fee_config(&env).is_some();

        let proposal = ProposedFeeConfig {
            fee_bps,
            fee_collector: fee_collector.clone(),
            activation_time,
            proposed_at: now,
        };

        set_proposed_fee_config(&env, &proposal);

        if is_replacement {
            events::emit_fee_proposal_replaced(&env, &admin, fee_bps, &fee_collector, activation_time);
        } else {
            events::emit_fee_proposal_created(&env, &admin, fee_bps, &fee_collector, activation_time);
        }

        Ok(())
    }

    /// Cancel a pending protocol fee proposal (#1611).
    pub fn cancel_protocol_fee_proposal(
        env: Env,
        admin: Address,
    ) -> Result<(), ContractError> {
        admin.require_auth();

        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        if admin != stored_admin {
            return Err(ContractError::NotAdmin);
        }

        if get_proposed_fee_config(&env).is_none() {
            return Err(ContractError::NoPendingFeeProposal);
        }

        clear_proposed_fee_config(&env);
        events::emit_fee_proposal_cancelled(&env, &admin);

        Ok(())
    }

    /// Activate a proposed protocol fee configuration after its activation time (#1611).
    pub fn activate_protocol_fee(
        env: Env,
        admin: Address,
    ) -> Result<(), ContractError> {
        admin.require_auth();

        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        if admin != stored_admin {
            return Err(ContractError::NotAdmin);
        }

        let proposal = get_proposed_fee_config(&env)
            .ok_or(ContractError::NoPendingFeeProposal)?;

        let now = ledger_timestamp(&env)?;
        if now < proposal.activation_time {
            return Err(ContractError::FeeActivationTimeNotReached);
        }

        set_protocol_fee_config(
            &env,
            ProtocolFeeConfig {
                fee_bps: proposal.fee_bps,
                fee_collector: proposal.fee_collector.clone(),
            },
        );

        clear_proposed_fee_config(&env);
        events::emit_fee_proposal_activated(&env, &admin, proposal.fee_bps, &proposal.fee_collector);

        Ok(())
    }

    /// Read the currently pending protocol fee proposal, if one exists.
    pub fn get_proposed_protocol_fee(env: Env) -> Option<ProposedFeeConfig> {
        get_proposed_fee_config(&env)
    }

    // =========================================================================
    // Compact key utilities (public for off-chain verification)
    // =========================================================================

    /// Compute and return the compact 32-byte storage key for a subscription pair.
    ///
    /// Useful for off-chain tooling that wants to inspect raw storage entries.
    ///
    /// # Parameters
    /// - `subscriber`: Account whose subscription is being identified.
    /// - `merchant`: Payment recipient in the subscription pair.
    ///
    /// # Returns
    /// The deterministic 32-byte SHA-256 storage key. No authorization is required.
    pub fn compute_subscription_key(
        env: Env,
        subscriber: Address,
        merchant: Address,
    ) -> BytesN<32> {
        subscription_key(&env, &subscriber, &merchant)
    }

    /// Return all subscription key hashes indexed for a given merchant.
    ///
    /// Off-chain tools can iterate these hashes to enumerate all active
    /// subscriptions the merchant participates in.
    ///
    /// # Parameters
    /// - `merchant`: Merchant whose index is queried.
    ///
    /// # Returns
    /// The indexed subscription hashes, or an empty vector if no index exists.
    /// No authorization is required.
    pub fn get_merchant_subscription_keys(env: Env, merchant: Address) -> Vec<BytesN<32>> {
        let idx_key = DataKey::MerchantIndex(merchant);
        env.storage()
            .persistent()
            .get(&idx_key)
            .unwrap_or_else(|| Vec::new(&env))
    }

    /// Return all active subscriptions for a merchant, including full data
    /// and the subscriber address for each entry.
    ///
    /// Iterates the merchant's subscriber roster (`DataKey::MerchantSubscribers`)
    /// and resolves each subscriber's `SubscriptionData` from persistent storage.
    /// Entries whose storage key has expired or been removed (e.g. race between
    /// cancel and this query) are silently skipped.
    ///
    /// Read-only; no authorization required.  Merchant dashboards and off-chain
    /// indexers can call this to display all active subscribers and their payment
    /// schedules in a single on-chain query.
    ///
    /// # Returns
    /// A `Vec<SubscriptionEntry>` where each element pairs a subscriber address
    /// with its `SubscriptionData`.  Returns an empty vec if the merchant has no
    /// active subscriptions or no roster entry exists.
    ///
    /// # Parameters
    /// - `merchant`: Merchant whose active subscriptions are queried.
    pub fn get_merchant_subscriptions(env: Env, merchant: Address) -> Vec<SubscriptionEntry> {
        let roster_key = DataKey::MerchantSubscribers(merchant.clone());
        let subscribers: Vec<Address> = env
            .storage()
            .persistent()
            .get(&roster_key)
            .unwrap_or_else(|| Vec::new(&env));

        let mut entries: Vec<SubscriptionEntry> = Vec::new(&env);
        for subscriber in subscribers.iter() {
            let hash = subscription_key(&env, &subscriber, &merchant);
            let key = DataKey::Subscription(hash);
            if let Some(data) = env
                .storage()
                .persistent()
                .get::<DataKey, SubscriptionData>(&key)
            {
                entries.push_back(SubscriptionEntry {
                    subscriber: subscriber.clone(),
                    data,
                });
            }
            // Entries absent from persistent storage (expired or already cancelled)
            // are silently skipped to keep the response clean.
        }
        entries
    }

    // =========================================================================
    // Core subscription entry points
    // =========================================================================

    /// Create or update a recurring payment subscription.
    ///
    /// # Parameters
    /// - `subscriber`: Account authorizing recurring payments.
    /// - `merchant`: Account that receives payments; must differ from `subscriber`.
    /// - `token`: SEP-41 token contract used for the payments.
    /// - `amount`: Positive payment amount in token base units, at most `MAX_AMOUNT`.
    /// - `interval`: Seconds between payments, from 86,400 through 31,536,000.
    /// - `strict`: If true, reject when token allowance is less than `amount`;
    ///   otherwise emit a low-allowance event and still create the subscription.
    /// - `grace_period`: Optional grace-period duration in seconds.
    ///
    /// # Authorization
    /// Requires authorization from `subscriber`.
    ///
    /// # Returns
    /// `Ok(())` after storing the subscription and emitting its event.
    ///
    /// # Errors
    /// Returns the corresponding `ContractError` for invalid amount or interval,
    /// self-subscription, invalid timestamp, or insufficient allowance in strict
    /// mode.
    pub fn subscribe(
        env: Env,
        subscriber: Address,
        merchant: Address,
        token: Address,
        amount: i128,
        interval: u64,
        strict: bool,
        grace_period: Option<u64>,
    ) -> Result<(), ContractError> {
        subscriber.require_auth();

        if subscriber == merchant {
            return Err(ContractError::SelfSubscription);
        }
        if amount <= 0 {
            return Err(ContractError::AmountMustBePositive);
        }
        if amount > MAX_AMOUNT {
            return Err(ContractError::AmountTooLarge);
        }
        if let Some(config) = env
            .storage()
            .instance()
            .get::<_, AdminConfig>(&DataKey::AdminConfig)
        {
            if amount > config.max_amount {
                return Err(ContractError::AmountExceedsLimit);
            }
        }
        if interval < 86_400 {
            return Err(ContractError::IntervalTooShort);
        }
        if interval > 31_536_000 {
            return Err(ContractError::IntervalTooLong);
        }

        let hash = subscription_key(&env, &subscriber, &merchant);
        let subscription_key_storage = DataKey::Subscription(hash.clone());
        let index_key = DataKey::MerchantIndex(merchant.clone());
        let index: Vec<BytesN<32>> = env.storage().persistent().get(&index_key)
            .unwrap_or_else(|| Vec::new(&env));
        if !env.storage().persistent().has(&subscription_key_storage)
            && index.len() >= MAX_MERCHANT_SUBSCRIPTIONS {
            return Err(ContractError::MerchantSubscriptionLimitReached);
        }

        // Allowance validation (#346).
        let contract_address = env.current_contract_address();
        if token == contract_address {
            return Err(ContractError::InvalidTokenAddress);
        }

        // Token lifecycle validation (#1608)
        let token_status_opt = storage::get_token_status(&env, &token);
        if storage::is_token_allowlist_enabled(&env) {
            match token_status_opt {
                Some(TokenStatus::Active) => {}
                Some(TokenStatus::Disabled) => return Err(ContractError::TokenDisabled),
                Some(TokenStatus::Retired) => return Err(ContractError::TokenRetired),
                None => return Err(ContractError::TokenNotAllowed),
            }
        } else {
            match token_status_opt {
                Some(TokenStatus::Disabled) => return Err(ContractError::TokenDisabled),
                Some(TokenStatus::Retired) => return Err(ContractError::TokenRetired),
                _ => {}
            }
        }

        let token_client = token::Client::new(&env, &token);
        token_client.symbol();
        let token_decimals = token_client.decimals();
        if token_decimals > MAX_SUPPORTED_DECIMALS {
            return Err(ContractError::UnsupportedTokenDecimals);
        }
        let allowance = token_client.allowance(&subscriber, &contract_address);

        if allowance < amount {
            if strict {
                return Err(ContractError::InsufficientAllowance);
            } else {
                events::emit_low_allowance(&env, &subscriber, &merchant, &token, allowance, amount);
            }
        }

        let ts = ledger_timestamp(&env)?;
        let max_horizon = storage::get_max_horizon(&env);
        let next_payment = validate_schedule_horizon(ts, interval, max_horizon)?;
        let data = SubscriptionData {
            token: token.clone(),
            amount,
            interval,
            next_payment,
            is_paused: false,
            grace_period: grace_period.unwrap_or(0),
            overdue_since: None,
            payment_nonce: 0,
            paused_until: None,
        };

        // Compact key (#347): sha256(subscriber_xdr ++ merchant_xdr).
        let key = subscription_key_storage;
        env.storage().persistent().set(&key, &data);
        env.storage()
            .persistent()
            .extend_ttl(&key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);

        // Update merchant index for enumeration.
        index_add(&env, &merchant, hash);
        // Update subscriber roster for merchant dashboard queries.
        roster_add(&env, &merchant, &subscriber);

        events::emit_subscribe(&env, &subscriber, &merchant, &token, amount);

        Ok(())
    }

    /// Onboard a subscription with explicit token decimal configuration.
    ///
    /// Validates that the caller's explicit decimal configuration matches on-chain
    /// token metadata and does not exceed [`MAX_SUPPORTED_DECIMALS`]. Rejects unsupported
    /// or inconsistent decimal metadata before writing any subscription state.
    pub fn subscribe_with_decimals(
        env: Env,
        subscriber: Address,
        merchant: Address,
        token: Address,
        amount: i128,
        interval: u64,
        strict: bool,
        grace_period: Option<u64>,
        expected_decimals: u32,
    ) -> Result<(), ContractError> {
        let token_client = token::Client::new(&env, &token);
        token_client.symbol();
        let decimals = token_client.decimals();
        if decimals > MAX_SUPPORTED_DECIMALS {
            return Err(ContractError::UnsupportedTokenDecimals);
        }
        if decimals != expected_decimals {
            return Err(ContractError::InconsistentTokenDecimals);
        }
        Self::subscribe(env, subscriber, merchant, token, amount, interval, strict, grace_period)
    }

    /// Read-only validation of token metadata and decimal configuration.
    ///
    /// # Returns
    /// The token's on-chain decimal count if supported and consistent with `expected_decimals`.
    ///
    /// # Errors
    /// - `ContractError::UnsupportedTokenDecimals` if decimals > 18.
    /// - `ContractError::InconsistentTokenDecimals` if expected_decimals is provided and does not match.
    pub fn validate_token_decimals(
        env: Env,
        token: Address,
        expected_decimals: Option<u32>,
    ) -> Result<u32, ContractError> {
        let token_client = token::Client::new(&env, &token);
        token_client.symbol();
        let decimals = token_client.decimals();
        if decimals > MAX_SUPPORTED_DECIMALS {
            return Err(ContractError::UnsupportedTokenDecimals);
        }
        if let Some(expected) = expected_decimals {
            if decimals != expected {
                return Err(ContractError::InconsistentTokenDecimals);
            }
        }
        Ok(decimals)
    }

    /// Update amount and/or interval of an existing subscription in-place.
    ///
    /// Unlike cancel + re-subscribe, this entry point preserves `next_payment` so the
    /// subscriber's current billing cycle is not disrupted and they cannot be charged
    /// immediately after an upgrade/downgrade.
    ///
    /// # Authorization
    /// Requires a valid signature from `subscriber`.
    ///
    /// # Parameters
    /// - `subscriber`:   Account being charged.
    /// - `merchant`:     Account receiving payments.
    /// - `new_amount`:   Replacement payment amount. Must be > 0 and <= 10^18.
    /// - `new_interval`: Replacement interval in seconds. Must be in [86400, 31536000].
    ///
    /// # Returns
    /// `Ok(())` after storing the new terms and emitting an update event.
    ///
    /// # Errors
    /// - `ContractError::NoActiveSubscription` — no subscription exists for the pair.
    /// - `ContractError::AmountMustBePositive` — if `new_amount <= 0`.
    /// - `ContractError::AmountTooLarge`       — if `new_amount > 10^18`.
    /// - `ContractError::IntervalTooShort`     — if `new_interval < 86400`.
    /// - `ContractError::IntervalTooLong`      — if `new_interval > 31536000`.
    pub fn update_subscription(
        env: Env,
        subscriber: Address,
        merchant: Address,
        new_amount: i128,
        new_interval: u64,
    ) -> Result<(), ContractError> {
        // 1. Authorization — subscriber controls their own subscription terms.
        subscriber.require_auth();

        // 2. Verify subscription exists.
        let hash = subscription_key(&env, &subscriber, &merchant);
        let key = DataKey::Subscription(hash);
        let mut data: SubscriptionData = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ContractError::NoActiveSubscription)?;

        // 3. Validate new amount (same rules as subscribe()).
        if new_amount <= 0 {
            return Err(ContractError::AmountMustBePositive);
        }
        if new_amount > MAX_AMOUNT {
            return Err(ContractError::AmountTooLarge);
        }

        // 4. Validate new interval and horizon (same rules as subscribe()).
        if new_interval < 86_400 {
            return Err(ContractError::IntervalTooShort);
        }
        if new_interval > 31_536_000 {
            return Err(ContractError::IntervalTooLong);
        }

        let now = ledger_timestamp(&env)?;
        let max_horizon = storage::get_max_horizon(&env);
        let _ = validate_schedule_horizon(now, new_interval, max_horizon)?;

        let max_allowed = now
            .checked_add(max_horizon)
            .ok_or(ContractError::InvalidTimestamp)?;
        if data.next_payment > max_allowed {
            return Err(ContractError::ScheduleHorizonExceeded);
        }

        // 5. Capture old values for the event before overwriting.
        let old_amount = data.amount;
        let old_interval = data.interval;

        // 6. Update in-place — deliberately do NOT touch next_payment so the
        //    subscriber's current billing cycle continues uninterrupted.
        data.amount = new_amount;
        data.interval = new_interval;

        // 7. Persist.
        env.storage().persistent().set(&key, &data);

        // 8. Extend TTL (same policy as subscribe()).
        env.storage()
            .persistent()
            .extend_ttl(&key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);

        // 9. Emit updated event with old and new values for off-chain indexing.
        events::emit_updated(
            &env,
            &subscriber,
            &merchant,
            old_amount,
            new_amount,
            old_interval,
            new_interval,
        );
        events::emit_terms_changed_v2(
            &env,
            &subscriber,
            &merchant,
            &data.token,
            old_amount,
            old_interval,
            new_amount,
            new_interval,
        );

        Ok(())
    }

    /// Temporarily suspend an active subscription (issue #795).
    ///
    /// While paused, `execute_payment` rejects collection attempts with
    /// `ContractError::SubscriptionPaused` — the subscriber is not charged and
    /// `next_payment` is left untouched until the subscription resumes.
    ///
    /// # Parameters
    /// - `resume_at`: Optional unix timestamp. When set, the next call to
    ///   `execute_payment` at or after this time automatically clears the pause.
    ///   When `None`, the subscription stays paused until an explicit
    ///   `resume_subscription` call.
    /// - `token`: Token contract address associated with the subscription. The
    ///   subscription record remains authoritative for payment execution.
    ///
    /// # Authorization
    /// Requires a valid signature from `subscriber`.
    ///
    /// # Errors
    /// - `ContractError::NoActiveSubscription` — no subscription exists for the pair.
    /// - `ContractError::SubscriptionPaused`    — the subscription is already paused.
    /// - `ContractError::InvalidTimestamp`      — `resume_at` is not strictly in the future.
    ///
    /// # Returns
    /// `Ok(())` after the pause has been stored and its event emitted.
    pub fn pause_subscription(
        env: Env,
        subscriber: Address,
        merchant: Address,
        token: Address,
        resume_at: Option<u64>,
    ) -> Result<(), ContractError> {
        subscriber.require_auth();

        let hash = subscription_key(&env, &subscriber, &merchant);
        let key = DataKey::Subscription(hash);
        let mut data: SubscriptionData = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ContractError::NoActiveSubscription)?;

        if data.is_paused {
            return Err(ContractError::SubscriptionPaused);
        }

        if let Some(resume_ts) = resume_at {
            let now = ledger_timestamp(&env)?;
            if resume_ts <= now {
                return Err(ContractError::InvalidTimestamp);
            }
        }

        data.is_paused = true;
        data.paused_until = resume_at;
        env.storage().persistent().set(&key, &data);
        env.storage()
            .persistent()
            .extend_ttl(&key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);

        events::emit_paused(&env, &subscriber, &merchant, resume_at);

        Ok(())
    }

    /// Reactivate a paused subscription immediately (issue #795).
    ///
    /// Recomputes `next_payment` from the current ledger time so the subscriber
    /// is never charged for time spent paused. Can be called ahead of a
    /// subscription's `paused_until` timestamp — it does not need to have elapsed.
    ///
    /// # Authorization
    /// Requires a valid signature from `subscriber`.
    ///
    /// # Errors
    /// - `ContractError::NoActiveSubscription` — no subscription exists for the pair.
    /// - `ContractError::SubscriptionNotPaused` — the subscription is not currently paused.
    ///
    /// # Parameters
    /// - `subscriber`: Subscriber authorizing the resume.
    /// - `merchant`: Merchant paired with the subscription.
    /// - `token`: Token contract address associated with the subscription.
    ///
    /// # Returns
    /// `Ok(())` after clearing the pause and scheduling the next payment from
    /// the current ledger timestamp.
    pub fn resume_subscription(
        env: Env,
        subscriber: Address,
        merchant: Address,
        token: Address,
    ) -> Result<(), ContractError> {
        subscriber.require_auth();

        let hash = subscription_key(&env, &subscriber, &merchant);
        let key = DataKey::Subscription(hash);
        let mut data: SubscriptionData = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ContractError::NoActiveSubscription)?;

        if !data.is_paused {
            return Err(ContractError::SubscriptionNotPaused);
        }

        let now = ledger_timestamp(&env)?;
        data.is_paused = false;
        data.paused_until = None;
        data.next_payment = checked_next_payment(now, data.interval)?;
        env.storage().persistent().set(&key, &data);
        env.storage()
            .persistent()
            .extend_ttl(&key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);

        events::emit_resumed(&env, &subscriber, &merchant, data.next_payment);

        Ok(())
    }

    /// Collect the next recurring payment for an active subscription.
    ///
    /// # Authorization
    /// Requires a valid signature from `merchant`.
    ///
    /// # Fee split
    ///
    /// If a protocol fee is configured (via `set_protocol_fee`), the payment is
    /// split on execution:
    ///
    /// ```text
    /// fee    = amount * fee_bps / 10_000   (integer division — rounds down)
    /// merchant_amount = amount - fee
    /// ```
    ///
    /// Two transfers are made:
    /// 1. `subscriber → merchant`        for `merchant_amount`
    /// 2. `subscriber → fee_collector`   for `fee`
    ///
    /// When `fee_bps = 0` (the default) only one transfer is made and behaviour
    /// is identical to the pre-fee implementation.
    ///
    /// # Parameters
    /// - `subscriber`: Account whose subscription is charged.
    /// - `merchant`: Merchant authorizing collection.
    /// - `token`: Token argument retained for the public interface; the stored
    ///   subscription token is used for transfer.
    ///
    /// # Returns
    /// `Ok(())` after transfer, storage update, and event emission.
    ///
    /// # Errors
    /// Returns the corresponding `ContractError` when the subscription is
    /// missing, payment is not due, it is paused, allowance or balance is
    /// insufficient, or timestamp/nonce arithmetic fails.
    pub fn execute_payment(
        env: Env,
        subscriber: Address,
        merchant: Address,
        token: Address,
    ) -> Result<(), ContractError> {
        merchant.require_auth();

        let hash = subscription_key(&env, &subscriber, &merchant);
        let key = DataKey::Subscription(hash.clone());
        let mut data: SubscriptionData = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ContractError::NoActiveSubscription)?;

        let now = ledger_timestamp(&env)?;
        if data.is_paused {
            if let Some(resume_at) = data.paused_until {
                if now >= resume_at {
                    data.is_paused = false;
                    data.paused_until = None;
                    data.next_payment = checked_next_payment(now, data.interval)?;
                } else {
                    return Err(ContractError::SubscriptionPaused);
                }
            } else {
                return Err(ContractError::SubscriptionPaused);
            }
        }
        if now < data.next_payment {
            return Err(ContractError::PaymentNotDue);
        }

        // Token lifecycle validation (#1608): retired tokens cannot settle obligations.
        // Note: Disabled tokens are explicitly permitted to settle existing subscriptions.
        if let Some(TokenStatus::Retired) = storage::get_token_status(&env, &data.token) {
            return Err(ContractError::TokenRetired);
        }

        // ── Duplicate execution guard (#1083) ────────────────────────────────
        // Check whether this (subscription_hash, payment_nonce) pair was already
        // executed.  The marker is written to temporary storage after a successful
        // transfer, so a retry that lands before next_payment is advanced would
        // hit PaymentNotDue above.  This guard covers the narrow window where a
        // transaction is submitted twice in the same ledger before state is flushed.
        if has_execution_marker(&env, &hash, data.payment_nonce) {
            return Err(ContractError::DuplicateExecution);
        }

        let contract_address = env.current_contract_address();
        let token_client = token::Client::new(&env, &data.token);

        // Allowance check (Issue #51): verify the subscriber has approved the contract
        // to spend at least the payment amount before touching the token contract.
        let allowance = token_client.allowance(&subscriber, &contract_address);
        if allowance < data.amount {
            events::emit_insufficient_allowance(
                &env,
                &subscriber,
                &merchant,
                allowance,
                data.amount,
            );
            return Err(ContractError::InsufficientAllowance);
        }

        // Balance check: verify the subscriber actually holds enough tokens.
        let subscriber_balance = token_client.balance(&subscriber);
        if subscriber_balance < data.amount {
            let overdue_since = data.overdue_since.unwrap_or(now);
            data.overdue_since = Some(overdue_since);
            env.storage().persistent().set(&key, &data);
            events::emit_payment_transfer_failure(
                &env,
                &subscriber,
                &merchant,
                data.amount,
                overdue_since,
            );
            return Err(ContractError::TransferFailed);
        }

        // Apply protocol fee split when configured.
        let fee_config = get_protocol_fee_config(&env);
        let (merchant_amount, fee_amount, fee_collector_opt) = match &fee_config {
            Some(cfg) if cfg.fee_bps > 0 => {
                let fee = data.amount * (cfg.fee_bps as i128) / 10_000;
                (data.amount - fee, fee, Some(cfg.fee_collector.clone()))
            }
            _ => (data.amount, 0, None),
        };

        // Calculate explicit settlement breakdown with checked arithmetic.
        let settlement = calculate_settlement(data.amount)?;

        // Emit settlement event with gross, fee, and net breakdown.
        events::emit_payment_settled(&env, &subscriber, &merchant, &data.token, &settlement);

        // 5. Transfer succeeded — calculate next payment with late-payment-aware logic.
        //
        // LATE PAYMENT RESCHEDULING:
        // When a payment is collected after its originally scheduled time, we must decide
        // whether to reschedule relative to:
        //   (a) The old due date (preserving the original schedule)
        //   (b) The current time (absorbing the delay into the future)
        //
        // Current implementation uses approach (b): next_payment = now + interval
        //
        // This means:
        // - On-time payment:  next_payment advances predictably by interval
        // - Late payment:     the delay is absorbed, and the next payment is scheduled
        //                     from the current collection time, not the old due date
        //
        // Rationale for approach (b):
        //   - Simpler contract logic (no need to track "missed cycles")
        //   - Prevents compounding if multiple payments fail in succession
        //   - Off-chain services can track the original schedule in their own records
        //   - Merchants can implement custom rescheduling logic in backend (e.g.,
        //     retroactively charge for missed payments, or apply grace periods)
        //
        // Alternative (approach a) would be:
        //   next_payment = data.next_payment + data.interval
        //   This preserves the schedule but may cause "double-billing" if a late
        //   payment is followed immediately by another due payment.
        //
        data.next_payment = now + data.interval;
        data.overdue_since = None;
        data.payment_nonce = data.payment_nonce.checked_add(1).ok_or(ContractError::SequenceOverflow)?;
        env.storage().persistent().set(&key, &data);
        env.storage()
            .persistent()
            .extend_ttl(&key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);

        // Write execution marker for the NEW nonce so the next payment period is
        // protected from same-nonce replay attacks once the nonce advances again.
        // The marker for the OLD nonce (checked above) remains in temporary storage
        // until its TTL expires, preventing late-arriving duplicate transactions.
        write_execution_marker(&env, &hash, data.payment_nonce);

        events::emit_executed(&env, &subscriber, &merchant, &data.token, data.amount, data.payment_nonce);

        Ok(())
    }

    /// Attempt payment collection for each subscriber in one merchant-authorized call.
    ///
    /// Subscribers without an active, due, sufficiently funded subscription are
    /// reported as unsuccessful without aborting attempts for the other entries.
    ///
    /// # Parameters
    /// - `merchant`: Merchant authorizing collection for the batch.
    /// - `token`: Token argument retained for the public interface; each stored
    ///   subscription token is used for its transfer.
    /// - `subscribers`: Non-empty list of at most [`BATCH_MAX_SIZE`] subscriber
    ///   addresses. Each result corresponds to an input address.
    ///
    /// # Returns
    /// A vector of `(subscriber, succeeded)` results in input order.
    ///
    /// # Errors
    /// - `ContractError::EmptyBatch` — the subscriber list is empty.
    /// - `ContractError::BatchTooLarge` — the list exceeds [`BATCH_MAX_SIZE`].
    /// - `ContractError::InvalidTimestamp` — the ledger timestamp is invalid.
    ///
    /// Requires authorization from `merchant`.
    pub fn batch_execute_payment(
        env: Env,
        merchant: Address,
        token: Address,
        subscribers: Vec<Address>,
    ) -> Result<Vec<(Address, bool)>, ContractError> {
        merchant.require_auth();

        if subscribers.is_empty() {
            return Err(ContractError::EmptyBatch);
        }
        if subscribers.len() > BATCH_MAX_SIZE {
            return Err(ContractError::BatchTooLarge);
        }

        events::emit_batch_execute_initiated(&env, &merchant, subscribers.len() as u32);

        // Resolve fee config once for the entire batch.
        let fee_config = get_protocol_fee_config(&env);

        let now = ledger_timestamp(&env)?;
        let contract_address = env.current_contract_address();
        let mut results: Vec<(Address, bool)> = Vec::new(&env);
        let mut hashes_to_extend: Vec<soroban_sdk::BytesN<32>> = Vec::new(&env);

        for subscriber in subscribers.iter() {
            let hash = subscription_key(&env, &subscriber, &merchant);
            let key = DataKey::Subscription(hash.clone());

            let mut data: SubscriptionData = match env.storage().persistent().get(&key) {
                Some(d) => d,
                None => {
                    results.push_back((subscriber.clone(), false));
                    continue;
                }
            };

            // ── Time-lock guard (per subscriber) ─────────────────────────────────
            // Uses the same >= semantics as execute_payment: allowed when now >= next_payment.
            // A not-due subscriber is skipped (false result) without aborting the batch.
            if assert_payment_due(now, data.next_payment).is_err() {
                results.push_back((subscriber.clone(), false));
                continue;
            }

            if let Some(TokenStatus::Retired) = storage::get_token_status(&env, &data.token) {
                results.push_back((subscriber.clone(), false));
                continue;
            }

            let contract_address = env.current_contract_address();
            let token_client = token::Client::new(&env, &data.token);

            // Allowance check (Issue #51): skip subscriber if allowance is insufficient.
            let allowance = token_client.allowance(&subscriber, &contract_address);
            if allowance < data.amount {
                events::emit_insufficient_allowance(
                    &env,
                    &subscriber,
                    &merchant,
                    allowance,
                    data.amount,
                );
                results.push_back((subscriber.clone(), false));
                continue;
            }

            let balance = token_client.balance(&subscriber);
            if balance < data.amount {
                let overdue_since = data.overdue_since.unwrap_or(now);
                data.overdue_since = Some(overdue_since);
                env.storage().persistent().set(&key, &data);
                events::emit_payment_transfer_failure(
                    &env,
                    &subscriber,
                    &merchant,
                    data.amount,
                    overdue_since,
                );
                results.push_back((subscriber.clone(), false));
                continue;
            }

            // Apply protocol fee split when configured.
            let (merchant_amount, fee_amount, fee_collector_opt) = match &fee_config {
                Some(cfg) if cfg.fee_bps > 0 => {
                    let fee = data.amount * (cfg.fee_bps as i128) / 10_000;
                    (data.amount - fee, fee, Some(cfg.fee_collector.clone()))
                }
                _ => (data.amount, 0, None),
            };

            token_client.transfer(&subscriber, &merchant, &merchant_amount);

            if fee_amount > 0 {
                if let Some(ref collector) = fee_collector_opt {
                    token_client.transfer(&subscriber, collector, &fee_amount);
                    events::emit_fee_collected(&env, &subscriber, &merchant, collector, fee_amount);
                }
            }

            // Advance next_payment from now (actual collection time), consistent
            // with execute_payment behaviour.
            data.next_payment = now + data.interval;
            data.overdue_since = None;
            data.payment_nonce = data.payment_nonce.checked_add(1).ok_or(ContractError::SequenceOverflow)?;
            env.storage().persistent().set(&key, &data);
            hashes_to_extend.push_back(hash);

            events::emit_payment_transfer_success(&env, &subscriber, &merchant, data.amount);
            events::emit_executed(
                &env,
                &subscriber,
                &merchant,
                &data.token,
                data.amount,
                data.payment_nonce,
            );

            results.push_back((subscriber.clone(), true));
        }

        for hash in hashes_to_extend.iter() {
            let key = DataKey::Subscription(hash);
            env.storage()
                .persistent()
                .extend_ttl(&key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);
        }

        Ok(results)
    }

    /// Read-only preview of a batch payment collection, reporting per-item eligibility
    /// and failure reasons without mutating contract state or executing token transfers.
    ///
    /// Preserves input ordering and accurately identifies ineligible items, duplicate
    /// identifiers, un-due periods, paused status, or insufficient balances/allowances.
    ///
    /// # Parameters
    /// - `merchant`: Merchant whose subscriptions are previewed.
    /// - `token`: Token address retained for consistent batch interface.
    /// - `subscribers`: Ordered list of subscriber addresses (1 to 50 items).
    ///
    /// # Returns
    /// A vector of [`BatchPreviewItem`] structs preserving the input ordering.
    ///
    /// # Errors
    /// - `ContractError::EmptyBatch` if `subscribers` is empty.
    /// - `ContractError::BatchTooLarge` if `subscribers.len() > 50`.
    /// - `ContractError::InvalidTimestamp` if the ledger timestamp is invalid.
    pub fn preview_batch_payment(
        env: Env,
        merchant: Address,
        _token: Address,
        subscribers: Vec<Address>,
    ) -> Result<Vec<BatchPreviewItem>, ContractError> {
        if subscribers.is_empty() {
            return Err(ContractError::EmptyBatch);
        }
        if subscribers.len() > BATCH_MAX_SIZE {
            return Err(ContractError::BatchTooLarge);
        }

        let now = ledger_timestamp(&env)?;
        let contract_address = env.current_contract_address();

        let mut results = Vec::new(&env);
        let mut seen = Vec::new(&env);

        for subscriber in subscribers.iter() {
            // Check for duplicate in batch
            let mut is_dup = false;
            for prev in seen.iter() {
                if prev == subscriber {
                    is_dup = true;
                    break;
                }
            }

            if is_dup {
                let hash = subscription_key(&env, &subscriber, &merchant);
                let key = DataKey::Subscription(hash);
                let amount = env
                    .storage()
                    .persistent()
                    .get::<_, SubscriptionData>(&key)
                    .map(|d| d.amount)
                    .unwrap_or(0);
                results.push_back(BatchPreviewItem {
                    subscriber: subscriber.clone(),
                    eligible: false,
                    reason: BatchItemEligibility::DuplicateInBatch,
                    amount,
                });
                continue;
            }

            seen.push_back(subscriber.clone());

            let hash = subscription_key(&env, &subscriber, &merchant);
            let key = DataKey::Subscription(hash);
            let data_opt: Option<SubscriptionData> = env.storage().persistent().get(&key);

            let data = match data_opt {
                Some(d) => d,
                None => {
                    results.push_back(BatchPreviewItem {
                        subscriber: subscriber.clone(),
                        eligible: false,
                        reason: BatchItemEligibility::NoActiveSubscription,
                        amount: 0,
                    });
                    continue;
                }
            };

            // Check paused
            if data.is_paused {
                let still_paused = match data.paused_until {
                    Some(until) => now < until,
                    None => true,
                };
                if still_paused {
                    results.push_back(BatchPreviewItem {
                        subscriber: subscriber.clone(),
                        eligible: false,
                        reason: BatchItemEligibility::SubscriptionPaused,
                        amount: data.amount,
                    });
                    continue;
                }
            }

            // Check due
            if now < data.next_payment {
                results.push_back(BatchPreviewItem {
                    subscriber: subscriber.clone(),
                    eligible: false,
                    reason: BatchItemEligibility::PaymentNotDue,
                    amount: data.amount,
                });
                continue;
            }

            let token_client = token::Client::new(&env, &data.token);

            // Check allowance
            let allowance = token_client.allowance(&subscriber, &contract_address);
            if allowance < data.amount {
                results.push_back(BatchPreviewItem {
                    subscriber: subscriber.clone(),
                    eligible: false,
                    reason: BatchItemEligibility::InsufficientAllowance,
                    amount: data.amount,
                });
                continue;
            }

            // Check balance
            let balance = token_client.balance(&subscriber);
            if balance < data.amount {
                results.push_back(BatchPreviewItem {
                    subscriber: subscriber.clone(),
                    eligible: false,
                    reason: BatchItemEligibility::InsufficientBalance,
                    amount: data.amount,
                });
                continue;
            }

            // Eligible
            results.push_back(BatchPreviewItem {
                subscriber: subscriber.clone(),
                eligible: true,
                reason: BatchItemEligibility::Eligible,
                amount: data.amount,
            });
        }

        Ok(results)
    }

    /// Cancel an active subscription.
    ///
    /// Removes the subscription record from **persistent** storage and updates
    /// the merchant's subscription index.  When this is the merchant's last
    /// active subscription, the index entry itself is removed entirely from
    /// persistent storage (compaction), leaving no stale keys on the ledger.
    ///
    /// # Authorization
    /// Requires a valid signature from `subscriber`.
    ///
    /// # Parameters
    /// - `subscriber`: Subscriber authorizing cancellation.
    /// - `merchant`: Merchant paired with the subscription.
    /// - `token`: Token argument retained for the public interface.
    ///
    /// # Returns
    /// `Ok(())` after removing the subscription and updating the merchant indexes.
    ///
    /// # Errors
    /// - `ContractError::NoActiveSubscription` — no subscription exists for the pair.
    pub fn cancel(
        env: Env,
        subscriber: Address,
        merchant: Address,
        token: Address,
    ) -> Result<(), ContractError> {
        subscriber.require_auth();

        let hash = subscription_key(&env, &subscriber, &merchant);
        let key = DataKey::Subscription(hash.clone());
        if !env.storage().persistent().has(&key) {
            return Err(ContractError::NoActiveSubscription);
        }

        env.storage().persistent().remove(&key);

        // Remove from merchant index so enumeration stays accurate.
        index_remove(&env, &merchant, &hash);
        // Remove from subscriber roster so merchant dashboard queries stay accurate.
        roster_remove(&env, &merchant, &subscriber);

        events::emit_cancel(&env, &subscriber, &merchant);

        Ok(())
    }

    /// Atomically transfer an active subscription from one merchant to another.
    ///
    /// This is the canonical mechanism for merchant key rotation, account merges,
    /// and business sales: the subscription state (token, amount, interval,
    /// `next_payment`) is preserved exactly — no billing-cycle reset occurs.
    ///
    /// # Authorization
    /// Requires valid signatures from **both** `subscriber` and `old_merchant`.
    /// Neither party alone can reassign the subscription.
    ///
    /// # Parameters
    /// - `subscriber`:   The account currently subscribed to `old_merchant`.
    /// - `old_merchant`: The current recipient of payments.
    /// - `new_merchant`: The destination merchant address.
    ///
    /// # Atomicity
    /// The old storage entry is removed and the new entry is written in the same
    /// contract invocation.  The Soroban host either commits both changes or
    /// neither — there is no window where the subscription is absent.
    ///
    /// # Errors
    /// - `ContractError::NoActiveSubscription`      — no active subscription exists for
    ///                                                `(subscriber, old_merchant)`.
    /// - `ContractError::SameMerchant`              — `old_merchant == new_merchant`.
    /// - `ContractError::SelfSubscription`          — `subscriber == new_merchant`.
    /// - `ContractError::SubscriptionAlreadyExists` — a subscription already exists for
    ///                                                `(subscriber, new_merchant)`.
    ///
    /// # Returns
    /// `Ok(())` after the subscription and merchant indexes have been transferred.
    pub fn transfer_subscription(
        env: Env,
        subscriber: Address,
        old_merchant: Address,
        new_merchant: Address,
    ) -> Result<(), ContractError> {
        // Both parties must authorise the reassignment.
        subscriber.require_auth();
        old_merchant.require_auth();

        // Guard: transferring to the same address is a no-op and likely a mistake.
        if old_merchant == new_merchant {
            return Err(ContractError::SameMerchant);
        }

        // Guard: subscriber cannot become their own merchant.
        if subscriber == new_merchant {
            return Err(ContractError::SelfSubscription);
        }

        // Load the existing subscription — errors if absent.
        let old_hash = subscription_key(&env, &subscriber, &old_merchant);
        let old_key = DataKey::Subscription(old_hash.clone());
        let data: SubscriptionData = env
            .storage()
            .persistent()
            .get(&old_key)
            .ok_or(ContractError::NoActiveSubscription)?;

        // Guard: do not silently overwrite an existing subscription at the destination.
        let new_hash = subscription_key(&env, &subscriber, &new_merchant);
        let new_key = DataKey::Subscription(new_hash.clone());
        if env.storage().persistent().has(&new_key) {
            return Err(ContractError::SubscriptionAlreadyExists);
        }

        // Atomic swap: write new entry before removing old one so that the
        // subscription is never absent during the operation.
        env.storage().persistent().set(&new_key, &data);
        env.storage()
            .persistent()
            .extend_ttl(&new_key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);

        env.storage().persistent().remove(&old_key);

        // Update merchant subscription indexes.
        index_remove(&env, &old_merchant, &old_hash);
        index_add(&env, &new_merchant, new_hash);
        roster_remove(&env, &old_merchant, &subscriber);
        roster_add(&env, &new_merchant, &subscriber);

        events::emit_subscription_transferred(
            &env,
            &subscriber,
            &old_merchant,
            &new_merchant,
        );

        Ok(())
    }

    /// Propose transferring an active subscription to a new merchant with an explicit expiry.
    ///
    /// Requires authorization from both `subscriber` and `old_merchant`.
    /// Replaces any existing pending proposal for this subscription.
    pub fn propose_subscription_transfer(
        env: Env,
        subscriber: Address,
        old_merchant: Address,
        new_merchant: Address,
        expires_at: u64,
    ) -> Result<(), ContractError> {
        subscriber.require_auth();
        old_merchant.require_auth();

        if old_merchant == new_merchant {
            return Err(ContractError::SameMerchant);
        }
        if subscriber == new_merchant {
            return Err(ContractError::SelfSubscription);
        }

        let old_hash = subscription_key(&env, &subscriber, &old_merchant);
        let old_key = DataKey::Subscription(old_hash.clone());
        if !env.storage().persistent().has(&old_key) {
            return Err(ContractError::NoActiveSubscription);
        }

        let new_hash = subscription_key(&env, &subscriber, &new_merchant);
        let new_key = DataKey::Subscription(new_hash);
        if env.storage().persistent().has(&new_key) {
            return Err(ContractError::SubscriptionAlreadyExists);
        }

        let now = env.ledger().timestamp();
        if expires_at <= now {
            return Err(ContractError::InvalidTransferExpiry);
        }

        let proposal = TransferProposal {
            new_merchant: new_merchant.clone(),
            expires_at,
        };
        let prop_key = DataKey::TransferProposal(old_hash);
        env.storage().persistent().set(&prop_key, &proposal);
        env.storage()
            .persistent()
            .extend_ttl(&prop_key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);

        events::emit_transfer_proposed(&env, &subscriber, &old_merchant, &new_merchant, expires_at);

        Ok(())
    }

    /// Accept a pending subscription transfer proposal before it expires.
    ///
    /// Requires authorization from `new_merchant`.
    /// If `ledger.timestamp() > expires_at`, returns `TransferProposalExpired` and preserves existing ownership.
    /// If `ledger.timestamp() <= expires_at`, executes the transfer atomically and removes the proposal.
    pub fn accept_subscription_transfer(
        env: Env,
        subscriber: Address,
        old_merchant: Address,
        new_merchant: Address,
    ) -> Result<(), ContractError> {
        new_merchant.require_auth();

        let old_hash = subscription_key(&env, &subscriber, &old_merchant);
        let prop_key = DataKey::TransferProposal(old_hash.clone());
        let proposal: TransferProposal = env
            .storage()
            .persistent()
            .get(&prop_key)
            .ok_or(ContractError::NoTransferProposal)?;

        if proposal.new_merchant != new_merchant {
            return Err(ContractError::Unauthorized);
        }

        let now = env.ledger().timestamp();
        if now > proposal.expires_at {
            return Err(ContractError::TransferProposalExpired);
        }

        let old_key = DataKey::Subscription(old_hash.clone());
        let data: SubscriptionData = env
            .storage()
            .persistent()
            .get(&old_key)
            .ok_or(ContractError::NoActiveSubscription)?;

        let new_hash = subscription_key(&env, &subscriber, &new_merchant);
        let new_key = DataKey::Subscription(new_hash.clone());
        if env.storage().persistent().has(&new_key) {
            return Err(ContractError::SubscriptionAlreadyExists);
        }

        env.storage().persistent().set(&new_key, &data);
        env.storage()
            .persistent()
            .extend_ttl(&new_key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);

        env.storage().persistent().remove(&old_key);
        env.storage().persistent().remove(&prop_key);

        index_remove(&env, &old_merchant, &old_hash);
        index_add(&env, &new_merchant, new_hash);

        events::emit_subscription_transferred(
            &env,
            &subscriber,
            &old_merchant,
            &new_merchant,
        );

        Ok(())
    }

    /// Cancel a pending transfer proposal by the old merchant.
    pub fn cancel_transfer_proposal(
        env: Env,
        subscriber: Address,
        old_merchant: Address,
    ) -> Result<(), ContractError> {
        old_merchant.require_auth();

        let old_hash = subscription_key(&env, &subscriber, &old_merchant);
        let prop_key = DataKey::TransferProposal(old_hash);
        if !env.storage().persistent().has(&prop_key) {
            return Err(ContractError::NoTransferProposal);
        }

        env.storage().persistent().remove(&prop_key);
        events::emit_transfer_proposal_cancelled(&env, &subscriber, &old_merchant);

        Ok(())
    }

    /// Cancel a pending transfer proposal by the subscriber.
    pub fn cancel_transfer_proposal_by_subscriber(
        env: Env,
        subscriber: Address,
        old_merchant: Address,
    ) -> Result<(), ContractError> {
        subscriber.require_auth();

        let old_hash = subscription_key(&env, &subscriber, &old_merchant);
        let prop_key = DataKey::TransferProposal(old_hash);
        if !env.storage().persistent().has(&prop_key) {
            return Err(ContractError::NoTransferProposal);
        }

        env.storage().persistent().remove(&prop_key);
        events::emit_transfer_proposal_cancelled(&env, &subscriber, &old_merchant);

        Ok(())
    }

    /// Query the pending transfer proposal for a subscription, if one exists.
    pub fn get_transfer_proposal(
        env: Env,
        subscriber: Address,
        old_merchant: Address,
    ) -> Option<TransferProposal> {
        let old_hash = subscription_key(&env, &subscriber, &old_merchant);
        let prop_key = DataKey::TransferProposal(old_hash);
        env.storage().persistent().get(&prop_key)
    }

    /// Query active subscription details for a subscriber-merchant pair.
    ///
    /// Returns `Some(SubscriptionData)` if an active subscription exists, or
    /// `None` if the pair has no subscription (never subscribed, or cancelled).
    ///
    /// Read-only; no authorization required.
    ///
    /// # Parameters
    /// - `subscriber`: Subscriber whose record is queried.
    /// - `merchant`: Merchant paired with the subscriber.
    /// - `token`: Token argument retained for the public interface.
    ///
    /// # Returns
    /// `Some(SubscriptionData)` when the pair has an active record, otherwise `None`.
    pub fn get_subscription(
        env: Env,
        subscriber: Address,
        merchant: Address,
        token: Address,
    ) -> Option<SubscriptionData> {
        let hash = subscription_key(&env, &subscriber, &merchant);
        let key = DataKey::Subscription(hash);
        let data = env.storage().persistent().get(&key)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, MIN_TTL_LEDGERS, MAX_TTL_LEDGERS);
        Some(data)
    }

    /// Read-only subscription schedule preview (#1612).
    ///
    /// Computes the exact next due time and schedule status matching execution logic
    /// across Active, Paused, Cancelled, and Overdue states.
    ///
    /// Leaves contract storage and event history completely unmodified.
    /// Does not require authorization.
    pub fn preview_schedule(env: Env, subscriber: Address, merchant: Address) -> SchedulePreview {
        let now = env.ledger().timestamp();
        let hash = subscription_key(&env, &subscriber, &merchant);
        let key = DataKey::Subscription(hash);

        let data_opt: Option<SubscriptionData> = env.storage().persistent().get(&key);
        let data = match data_opt {
            Some(d) => d,
            None => {
                return SchedulePreview {
                    status: ScheduleStatus::Cancelled,
                    next_due_time: 0,
                    is_executable: false,
                    overdue_since: None,
                    paused_until: None,
                };
            }
        };

        if data.is_paused {
            if let Some(resume_at) = data.paused_until {
                if now >= resume_at {
                    let next_due =
                        checked_next_payment(now, data.interval).unwrap_or(data.next_payment);
                    let is_due = now >= next_due;
                    let status = if data.overdue_since.is_some() || is_due {
                        ScheduleStatus::Overdue
                    } else {
                        ScheduleStatus::Active
                    };
                    return SchedulePreview {
                        status,
                        next_due_time: next_due,
                        is_executable: is_due,
                        overdue_since: data.overdue_since,
                        paused_until: None,
                    };
                } else {
                    return SchedulePreview {
                        status: ScheduleStatus::Paused,
                        next_due_time: data.next_payment,
                        is_executable: false,
                        overdue_since: data.overdue_since,
                        paused_until: data.paused_until,
                    };
                }
            } else {
                return SchedulePreview {
                    status: ScheduleStatus::Paused,
                    next_due_time: data.next_payment,
                    is_executable: false,
                    overdue_since: data.overdue_since,
                    paused_until: None,
                };
            }
        }

        let is_due = now >= data.next_payment;
        let is_overdue = data.overdue_since.is_some() || is_due;
        let status = if is_overdue {
            ScheduleStatus::Overdue
        } else {
            ScheduleStatus::Active
        };

        SchedulePreview {
            status,
            next_due_time: data.next_payment,
            is_executable: is_due,
            overdue_since: data.overdue_since,
            paused_until: data.paused_until,
        }
    }

    /// Return the number of active subscriptions indexed for a given merchant.
    ///
    /// Uses the `MerchantIndex` persistent-storage vector maintained by `subscribe`
    /// and `cancel` (see `index_add` / `index_remove`).  Returns `0` when the
    /// merchant has no subscribers or the index entry has expired from
    /// persistent storage.
    ///
    /// Read-only; no authorization required.
    ///
    /// # Parameters
    /// - `merchant`: Merchant whose indexed subscriptions are counted.
    ///
    /// # Returns
    /// Number of indexed subscription hashes, or zero when no index is stored.
    pub fn get_subscription_count(env: Env, merchant: Address) -> u32 {
        let idx_key = DataKey::MerchantIndex(merchant);
        // `index_add`/`index_remove` write this key under `.persistent()`, so the
        // read side must match — reading via `.temporary()` would silently miss
        // every entry (different storage durability = different ledger key) and
        // always report 0.
        let index: Vec<BytesN<32>> = env
            .storage()
            .persistent()
            .get(&idx_key)
            .unwrap_or_else(|| Vec::new(&env));
        index.len()
    }

    /// Return the checked monotonic payment sequence number for an active subscription.
    ///
    /// # Returns
    /// The sequence number (0 initially, incremented by 1 on each successful payment).
    ///
    /// # Errors
    /// - `ContractError::NoActiveSubscription` if no active subscription exists.
    pub fn get_payment_sequence(
        env: Env,
        subscriber: Address,
        merchant: Address,
    ) -> Result<u32, ContractError> {
        let hash = subscription_key(&env, &subscriber, &merchant);
        let key = DataKey::Subscription(hash);
        let data: SubscriptionData = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ContractError::NoActiveSubscription)?;
        Ok(data.payment_nonce)
    }
}

#[cfg(test)]
mod test;

#[cfg(test)]
mod security_tests;

#[cfg(test)]
mod property_tests;

#[cfg(test)]
mod lifecycle_property_tests;

#[cfg(test)]
mod multi_token_tests;

#[cfg(test)]
mod regression_tests;

#[cfg(test)]
mod pause_resume_tests;

#[cfg(test)]
mod two_step_admin_transfer_tests;
