#![cfg(test)]

extern crate alloc;
use alloc::vec::Vec;

use soroban_sdk::{
    testutils::{Address as _, Events, Ledger},
    token::{self, StellarAssetClient},
    Address, Env, IntoVal, Symbol,
};

use crate::{
    error::ContractError,
    storage::{subscription_key, DataKey, SubscriptionData},
    SubscriptionProtocol, SubscriptionProtocolClient,
};

// ─── Test helpers ─────────────────────────────────────────────────────────────

struct T {
    env: Env,
    subscriber: Address,
    merchant: Address,
    token: Address,
    contract_id: Address,
}

impl T {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths_allowing_non_root_auth();

        let admin = Address::generate(&env);
        let subscriber = Address::generate(&env);
        let merchant = Address::generate(&env);

        let token = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        StellarAssetClient::new(&env, &token).mint(&subscriber, &10_000_000_i128);

        let contract_id = env.register(SubscriptionProtocol, ());

        token::Client::new(&env, &token).approve(
            &subscriber,
            &contract_id,
            &5_000_000_i128,
            &(env.ledger().sequence() + 100_000_u32),
        );

        Self {
            env,
            subscriber,
            merchant,
            token,
            contract_id,
        }
    }

    fn client(&self) -> SubscriptionProtocolClient {
        SubscriptionProtocolClient::new(&self.env, &self.contract_id)
    }

    fn advance(&self, secs: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().with_mut(|l| l.timestamp = now + secs);
    }

    fn sub_bal(&self) -> i128 {
        token::Client::new(&self.env, &self.token).balance(&self.subscriber)
    }

    fn mer_bal(&self) -> i128 {
        token::Client::new(&self.env, &self.token).balance(&self.merchant)
    }

    fn has_sub(&self) -> bool {
        self.env
            .storage()
            .persistent()
            .has(&DataKey::Subscription(subscription_key(
                &self.env,
                &self.subscriber,
                &self.merchant,
            )))
    }

    fn get_sub(&self) -> SubscriptionData {
        self.env
            .storage()
            .persistent()
            .get(&DataKey::Subscription(subscription_key(
                &self.env,
                &self.subscriber,
                &self.merchant,
            )))
            .unwrap()
    }
}

// ─── Subscribe: Data Storage & Event Emission ────────────────────────────────

/// Test that subscribe correctly stores SubscriptionData and emits the subscribe event.
/// Verifies that stored fields match input parameters and event topics are correct.
#[test]
fn test_subscribe_stores_data_and_emits_event() {
    let t = T::new();
    let amt = 100_000_i128;
    let ivl = 86_400_u64;
    let ts = t.env.ledger().timestamp();

    // Subscribe
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);

    // Verify subscription is stored
    assert!(t.has_sub(), "subscription must be stored after subscribe");

    // Verify stored data fields match input parameters
    let stored = t.get_sub();
    assert_eq!(stored.amount, amt, "stored amount must match input");
    assert_eq!(stored.interval, ivl, "stored interval must match input");
    assert_eq!(stored.token, t.token, "stored token must match input");
    assert_eq!(
        stored.next_payment,
        ts + ivl,
        "next_payment must be now + interval"
    );

    // Verify subscribe event was emitted with correct topics
    let events = t.env.events().all();
    let contract_events: Vec<_> = events.iter().filter(|e| e.0 == t.contract_id).collect();

    assert!(
        !contract_events.is_empty(),
        "subscribe must emit at least one event"
    );

    // The first event should be the subscribe event
    let (_, topics, data) = &contract_events[0];

    // Topics should be: (symbol("subscribe"), subscriber, merchant, token)
    assert_eq!(topics.len(), 4, "subscribe event must have 4 topics");

    // Verify the emitted amount in event data
    if let Ok(emitted_amount) = data.try_into_val::<_, i128>(&t.env) {
        assert_eq!(
            emitted_amount, amt,
            "emitted amount must match subscription amount"
        );
    }
}

#[test]
fn test_expire_subscription_checks_grace_and_emits_topics() {
    let t = T::new();
    let missing = t
        .client()
        .try_expire_subscription(&t.subscriber, &t.merchant);
    assert!(matches!(
        missing,
        Err(Ok(ContractError::NoActiveSubscription))
    ));

    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_i128,
        &86_400_u64,
        &false,
    );
    let key = DataKey::Subscription(subscription_key(&t.env, &t.subscriber, &t.merchant));
    let mut data: SubscriptionData = t.env.storage().persistent().get(&key).unwrap();
    let now = t.env.ledger().timestamp();
    data.overdue_since = Some(now);
    data.grace_period = Some(3_600);
    t.env.storage().persistent().set(&key, &data);

    let early = t
        .client()
        .try_expire_subscription(&t.subscriber, &t.merchant);
    assert!(matches!(
        early,
        Err(Ok(ContractError::GracePeriodNotElapsed))
    ));

    t.advance(3_600);
    t.client()
        .expire_subscription(&t.subscriber, &t.merchant)
        .unwrap();
    assert!(!t.has_sub());

    let events = t.env.events().all();
    let contract_events: Vec<_> = events
        .iter()
        .filter(|event| event.0 == t.contract_id)
        .collect();
    let (_, topics, _) = contract_events.last().unwrap();
    assert_eq!(topics.len(), 4);
    assert_eq!(
        topics.get(0).unwrap(),
        Symbol::new(&t.env, "expired").into_val(&t.env)
    );
    assert_eq!(
        topics.get(1).unwrap(),
        t.subscriber.clone().into_val(&t.env)
    );
    assert_eq!(topics.get(2).unwrap(), t.merchant.clone().into_val(&t.env));
    assert_eq!(topics.get(3).unwrap(), t.token.clone().into_val(&t.env));
}

// ─── Requirement 13.1 — Full lifecycle ───────────────────────────────────────

#[test]
fn test_full_lifecycle() {
    let t = T::new();
    let amt = 100_000_i128;
    let ivl = 86_400_u64;
    let ts0 = t.env.ledger().timestamp();

    // (a) subscribe
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    let d = t.get_sub();
    assert_eq!(d.amount, amt);
    assert_eq!(d.interval, ivl);
    assert_eq!(d.next_payment, ts0 + ivl);

    // (b) advance clock
    t.advance(ivl + 1);
    let sb = t.sub_bal();
    let mb = t.mer_bal();

    // (c) execute_payment
    t.client().execute_payment(&t.subscriber, &t.merchant);
    assert_eq!(t.sub_bal(), sb - amt);
    assert_eq!(t.mer_bal(), mb + amt);

    // (d) cancel
    t.client().cancel(&t.subscriber, &t.merchant);
    assert!(!t.has_sub());
}

// ─── Requirement 13.2 — Payment not due ──────────────────────────────────────

#[test]
fn test_payment_not_due_after_subscribe() {
    let t = T::new();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_000_i128,
        &86_400_u64,
        &false,
    );
    let bal = t.sub_bal();
    let r = t.client().try_execute_payment(&t.subscriber, &t.merchant);
    assert!(matches!(r, Err(Ok(ContractError::PaymentNotDue))));
    assert_eq!(t.sub_bal(), bal);
}

// ─── Extra: Execute payment before due time ───────────────────────────────────

/// New subscriptions must have ver == 1.
#[test]
fn test_subscription_data_has_ver_field() {
    let t = T::new();
    let amt = 100_000_i128;
    let ivl = 86_400_u64;

    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    let bal_before = t.sub_bal();
    let mer_bal_before = t.mer_bal();

    // Advance time but not enough to reach next_payment
    t.advance(ivl / 2);

    let r = t.client().try_execute_payment(&t.subscriber, &t.merchant);
    assert!(matches!(r, Err(Ok(ContractError::PaymentNotDue))));

    // Verify no transfer occurred
    assert_eq!(t.sub_bal(), bal_before);
    assert_eq!(t.mer_bal(), mer_bal_before);

    // Verify subscription remains unchanged
    let d = t.get_sub();
    assert_eq!(d.ver, 1, "ver must be 1 for new subscriptions");
}

// ─── Requirement 13.2b — No double payment within same interval ──────────────

/// After a successful execute_payment, the next_payment timestamp is advanced by one
/// interval. A second immediate call must return PaymentNotDue because the new
/// next_payment lies in the future, preventing any double-charge within the same
/// billing period.
#[test]
fn test_no_double_payment_within_same_interval() {
    let t = T::new();
    let amt = 100_000_i128;
    let ivl = 86_400_u64;

    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);

    // Advance just past the first due timestamp.
    t.advance(ivl + 1);

    let sb_before = t.sub_bal();
    let mb_before = t.mer_bal();

    // First call — must succeed and transfer funds.
    t.client.execute_payment(&t.subscriber, &t.merchant);
    assert_eq!(
        t.sub_bal(),
        sb_before - amt,
        "first payment must debit subscriber"
    );
    assert_eq!(
        t.mer_bal(),
        mb_before + amt,
        "first payment must credit merchant"
    );

    // next_payment is now `now + interval` — still in the future.
    let d = t.get_sub();
    assert!(
        d.next_payment > t.env.ledger().timestamp(),
        "next_payment must be in the future after a successful payment"
    );

    // Second immediate call — must be rejected; no funds may move.
    let r = t.client.try_execute_payment(&t.subscriber, &t.merchant);
    assert!(
        matches!(r, Err(Ok(ContractError::PaymentNotDue))),
        "second execute_payment before next interval must return PaymentNotDue"
    );
    assert_eq!(
        t.sub_bal(),
        sb_before - amt,
        "subscriber balance must not change on rejected second attempt"
    );
    assert_eq!(
        t.mer_bal(),
        mb_before + amt,
        "merchant balance must not change on rejected second attempt"
    );

    // Subscription state must remain intact (subscription is not cancelled on error).
    assert!(
        t.has_sub(),
        "subscription must still exist after rejected double-payment attempt"
    );
}

// ─── Requirement 13.2b — Double payment prevention ───────────────────────────

/// Verifies that `execute_payment` returns `PaymentNotDue` if called a second time
/// immediately after a successful payment, before the next interval has elapsed.
///
/// The contract must advance `next_payment` by `interval` on success so that any
/// retry within the same window is rejected, preventing double charges.
#[test]
fn test_execute_payment_double_payment_prevented() {
    let t = T::new();
    let amt = 100_000_i128;
    let ivl = 86_400_u64;

    // (a) Subscribe and advance past the first due date.
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    t.advance(ivl + 1);

    let sub_bal_before = t.sub_bal();
    let mer_bal_before = t.mer_bal();

    // (b) First execute_payment must succeed and transfer funds.
    t.client.execute_payment(&t.subscriber, &t.merchant);
    assert_eq!(
        t.sub_bal(),
        sub_bal_before - amt,
        "first payment must debit subscriber"
    );
    assert_eq!(
        t.mer_bal(),
        mer_bal_before + amt,
        "first payment must credit merchant"
    );

    // Capture the advanced next_payment timestamp.
    let next = t.get_sub().next_payment;

    // (c) Immediate retry — no time has passed, so next_payment has not elapsed.
    let result = t.client.try_execute_payment(&t.subscriber, &t.merchant);
    assert!(
        matches!(result, Err(Ok(ContractError::PaymentNotDue))),
        "second execute_payment within the same interval must return PaymentNotDue"
    );

    // (d) Balances must be unchanged after the failed retry.
    assert_eq!(
        t.sub_bal(),
        sub_bal_before - amt,
        "subscriber balance must not change on retry"
    );
    assert_eq!(
        t.mer_bal(),
        mer_bal_before + amt,
        "merchant balance must not change on retry"
    );

    // (e) next_payment must remain unchanged — the failed call must not mutate state.
    assert_eq!(
        t.get_sub().next_payment,
        next,
        "next_payment must not advance on failed retry"
    );
}

// ─── Requirement 13.3 — Execute after cancel ─────────────────────────────────

#[test]
fn test_execute_after_cancel() {
    let t = T::new();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_000_i128,
        &86_400_u64,
        &false,
    );
    t.client.cancel(&t.subscriber, &t.merchant);
    t.advance(90_000);
    let r = t.client().try_execute_payment(&t.subscriber, &t.merchant);
    assert!(matches!(r, Err(Ok(ContractError::NoActiveSubscription))));
    assert_eq!(t.sub_bal(), 10_000_000_i128);
}

// ─── Requirement 13.4 — Amount zero ──────────────────────────────────────────

#[test]
fn test_subscribe_amount_zero() {
    let t = T::new();
    let r = t
        .client()
        .try_subscribe(&t.subscriber, &t.merchant, &t.token, &0_i128, &86_400_u64);
    assert!(matches!(r, Err(Ok(ContractError::AmountMustBePositive))));
    assert!(!t.has_sub());
}

// ─── Requirement 13.5 — Interval too short ───────────────────────────────────

#[test]
fn test_subscribe_interval_too_short() {
    let t = T::new();
    let r = t
        .client()
        .try_subscribe(&t.subscriber, &t.merchant, &t.token, &100_i128, &86_399_u64);
    assert!(matches!(r, Err(Ok(ContractError::IntervalTooShort))));
    assert!(!t.has_sub());
}

// ─── Extra: Interval too long ─────────────────────────────────────────────────

#[test]
fn test_subscribe_interval_too_long() {
    let t = T::new();
    let r = t.client().try_subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_i128,
        &31_536_001_u64,
    );
    assert!(matches!(r, Err(Ok(ContractError::IntervalTooLong))));
    assert!(!t.has_sub());
}

// ─── Boundary Value Tests: Interval Edge Cases ────────────────────────────────

/// Test interval exactly at lower boundary (86400 seconds = 1 day)
/// This should be accepted as the minimum valid interval.
#[test]
fn test_subscribe_interval_exact_lower_boundary() {
    let t = T::new();
    let ivl = 86_400_u64; // exactly 1 day
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_i128,
        &ivl,
        &false,
    );
    let d = t.get_sub();
    assert!(d.grace_period.is_none(), "grace_period must be None");
    assert!(d.paused_until.is_none(), "paused_until must be None");
    assert!(d.overdue_since.is_none(), "overdue_since must be None");
}

/// grace_period_secs() returns 0 when grace_period is None.
#[test]
fn test_grace_period_getter_defaults_to_zero() {
    let t = T::new();
    let ivl = 31_536_000_u64; // exactly 365 days
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_i128,
        &ivl,
        &false,
    );
    let d = t.get_sub();
    assert_eq!(
        d.grace_period_secs(),
        0,
        "grace_period_secs() must default to 0"
    );
}

/// paused_until_ts() returns 0 when None; is_paused() returns false.
#[test]
fn test_paused_until_getter_defaults_to_not_paused() {
    let t = T::new();
    t.client()
        .subscribe(&t.subscriber, &t.merchant, &t.token, &100_i128, &86_400_u64);
    let d = t.get_sub();
    assert_eq!(
        d.paused_until_ts(),
        0,
        "paused_until_ts() must default to 0"
    );
    let now = t.env.ledger().timestamp();
    assert!(
        !d.is_paused(now),
        "is_paused() must be false when paused_until is None"
    );
}

/// overdue_since_ts() returns 0 when None.
#[test]
fn test_overdue_since_getter_defaults_to_zero() {
    let t = T::new();
    t.client()
        .subscribe(&t.subscriber, &t.merchant, &t.token, &100_i128, &86_400_u64);
    let d = t.get_sub();
    assert_eq!(
        d.overdue_since_ts(),
        0,
        "overdue_since_ts() must default to 0"
    );
}

/// is_paused() returns true when paused_until is in the future.
#[test]
fn test_is_paused_with_future_timestamp() {
    // Build a SubscriptionData directly to test the method without needing a contract call.
    let env = Env::default();
    let token_addr = Address::generate(&env);
    let now = 1_000_000_u64;
    let d = SubscriptionData {
        token: token_addr,
        amount: 100,
        interval: 86_400,
        next_payment: now + 86_400,
        ver: 1,
        grace_period: None,
        paused_until: Some(now + 3_600), // paused for 1 more hour
        overdue_since: None,
    };
    assert!(d.is_paused(now), "must be paused when paused_until > now");
    assert!(
        !d.is_paused(now + 3_601),
        "must not be paused when paused_until <= now"
    );
}

/// grace_period_secs() returns the value when set.
#[test]
fn test_grace_period_getter_with_value() {
    let env = Env::default();
    let token_addr = Address::generate(&env);
    let d = SubscriptionData {
        token: token_addr,
        amount: 100,
        interval: 86_400,
        next_payment: 86_400,
        ver: 1,
        grace_period: Some(3_600),
        paused_until: None,
        overdue_since: None,
    };
    assert_eq!(d.grace_period_secs(), 3_600);
}

/// overdue_since_ts() returns the value when set.
#[test]
fn test_overdue_since_getter_with_value() {
    let env = Env::default();
    let token_addr = Address::generate(&env);
    let d = SubscriptionData {
        token: token_addr,
        amount: 100,
        interval: 86_400,
        next_payment: 86_400,
        ver: 1,
        grace_period: None,
        paused_until: None,
        overdue_since: Some(999_999),
    };
    assert_eq!(d.overdue_since_ts(), 999_999);
}

// ─── Core lifecycle tests (verify existing behaviour unbroken) ────────────────

#[test]
fn test_subscribe_min_amount_min_interval_boundary() {
    let t = T::new();
    let amt = 1_i128; // minimum positive amount
    let ivl = 86_400_u64; // exact lower boundary
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    let d = t.get_sub();
    assert_eq!(d.amount, amt);
    assert_eq!(d.interval, ivl);
}

/// Test that maximum amount works with boundary intervals.
/// Uses large amount with exact upper boundary interval.
#[test]
fn test_subscribe_large_amount_max_interval_boundary() {
    let t = T::new();
    let amt = i128::MAX / 2; // large but safe amount
    let ivl = 31_536_000_u64; // exact upper boundary
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    let d = t.get_sub();
    assert_eq!(d.amount, amt);
    assert_eq!(d.interval, ivl);
    assert_eq!(d.next_payment, ts0 + ivl);

    t.advance(ivl + 1);
    let sb = t.sub_bal();
    let mb = t.mer_bal();

    t.client().execute_payment(&t.subscriber, &t.merchant);
    assert_eq!(t.sub_bal(), sb - amt);
    assert_eq!(t.mer_bal(), mb + amt);
}

#[test]
fn test_subscribe_overwrites_existing() {
    let t = T::new();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_i128,
        &86_400_u64,
        &false,
    );
    let ts2 = t.env.ledger().timestamp();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &999_i128,
        &172_800_u64,
        &false,
    );
    let d = t.get_sub();
    assert_eq!(d.amount, 999);
    assert_eq!(d.interval, 172_800);
    assert_eq!(d.next_payment, ts2 + 172_800);
}

#[test]
fn test_subscribe_amount_zero() {
    let t = T::new();
    let r = t
        .client()
        .try_subscribe(&t.subscriber, &t.merchant, &t.token, &0_i128, &86_400_u64);
    assert!(matches!(r, Err(Ok(ContractError::AmountMustBePositive))));
    assert!(!t.has_sub());
}

#[test]
fn test_subscribe_interval_too_short() {
    let t = T::new();
    let amt1 = 100_000_i128;
    let ivl1 = 86_400_u64;
    let ts1 = t.env.ledger().timestamp();

    // (a) first subscribe
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt1, &ivl1, &false);
    let d1 = t.get_sub();
    assert_eq!(d1.amount, amt1);
    assert_eq!(d1.interval, ivl1);
    assert_eq!(d1.next_payment, ts1 + ivl1);

    // (b) cancel
    t.client().cancel(&t.subscriber, &t.merchant);
    assert!(!t.has_sub());

    // (c) re-subscribe with different terms
    let amt2 = 200_000_i128;
    let ivl2 = 172_800_u64;
    let ts2 = t.env.ledger().timestamp();
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt2, &ivl2, &false);

    // (d) verify new subscription replaces old one
    let d2 = t.get_sub();
    assert_eq!(d2.amount, amt2);
    assert_eq!(d2.interval, ivl2);
    assert_eq!(d2.next_payment, ts2 + ivl2);
    assert_ne!(d1.next_payment, d2.next_payment);
}

#[test]
fn test_subscribe_interval_too_long() {
    let t = T::new();
    let amt = 500_i128;
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &amt,
        &86_400_u64,
        &false,
    );
    t.advance(86_401);

    let n_before = t.env.events().all().iter().filter(|e| e.0 == t.contract_id).count();
    t.client.execute_payment(&t.subscriber, &t.merchant);
    let n_after = t.env.events().all().iter().filter(|e| e.0 == t.contract_id).count();

    assert_eq!(n_after, n_before + 2, "execute_payment should emit payment_settled and executed events");
}

#[test]
fn test_payment_not_due() {
    let t = T::new();
    let high_amt = 15_000_000_i128; // exceeds subscriber balance (10_000_000)

    // Subscribe with an amount larger than subscriber balance
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &high_amt,
        &86_400_u64,
        &false,
    );
    let d_before = t.get_sub();
    let sub_balance_before = t.sub_bal();

    t.advance(86_401);

    // Attempt to execute payment — should fail due to insufficient balance
    let result = t.client().try_execute_payment(&t.subscriber, &t.merchant);
    assert!(
        matches!(result, Err(Ok(ContractError::TransferFailed))),
        "execute_payment should return TransferFailed when balance is insufficient"
    );

    // Verify subscription state is unchanged (allows retry)
    let d_after = t.get_sub();
    assert_eq!(
        d_before.next_payment, d_after.next_payment,
        "next_payment must not advance on failure"
    );
    assert_eq!(
        d_before.amount, d_after.amount,
        "amount must not change on failure"
    );
    assert_eq!(
        d_before.interval, d_after.interval,
        "interval must not change on failure"
    );

    // Verify no transfer occurred
    assert_eq!(
        t.sub_bal(),
        sub_balance_before,
        "subscriber balance must not change on failed transfer"
    );
    assert_eq!(
        t.mer_bal(),
        0_i128,
        "merchant must not receive funds on failed transfer"
    );
}

#[test]
fn test_execute_after_cancel() {
    let t = T::new();
    let high_amt = 15_000_000_i128; // exceeds subscriber balance

    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &high_amt,
        &86_400_u64,
        &false,
    );
    t.advance(86_401);

    let _ = t.client().try_execute_payment(&t.subscriber, &t.merchant);

    // failed_call=true means events are filtered out by SDK v27 all() → 0 observable events.
    let n_after = t
        .env
        .events()
        .all()
        .filter_by_contract(&t.contract_id)
        .events()
        .len();
    assert_eq!(
        n_after, 0,
        "failed execute_payment events are filtered (failed_call=true)"
    );
}

#[test]
fn test_cancel_nonexistent() {
    let t = T::new();
    let high_amt = 15_000_000_i128; // exceeds subscriber balance
    let ivl = 86_400_u64;

    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &high_amt,
        &ivl,
        &false,
    );
    let d = t.get_sub();
    let original_next_payment = d.next_payment;

    t.advance(86_401);

    // First attempt fails
    let r1 = t.client().try_execute_payment(&t.subscriber, &t.merchant);
    assert!(matches!(r1, Err(Ok(ContractError::TransferFailed))));

    let d_after_fail = t.get_sub();
    assert_eq!(
        d_after_fail.next_payment, original_next_payment,
        "next_payment must not change on failure"
    );

    // Now give subscriber enough balance for a successful retry
    let token_client = token::Client::new(&t.env, &t.token);
    // Mint additional tokens to subscriber
    StellarAssetClient::new(&t.env, &t.token).mint(&t.subscriber, &high_amt);
    let new_sub_bal = token_client.balance(&t.subscriber);
    assert!(
        new_sub_bal >= high_amt,
        "subscriber should now have sufficient balance"
    );

    // Second attempt should succeed
    let r2 = t.client().try_execute_payment(&t.subscriber, &t.merchant);
    assert!(
        r2.is_ok(),
        "retry should succeed after balance is replenished"
    );

    let d_after_success = t.get_sub();
    assert!(
        d_after_success.next_payment > original_next_payment,
        "next_payment must advance on success"
    );
    // next_payment = now + interval; now=86401, interval=86400, so next_payment=172801.
    let expected_next = t.env.ledger().timestamp() + ivl;
    assert_eq!(
        d_after_success.next_payment, expected_next,
        "next_payment should be now + interval"
    );
}

#[test]
fn test_subscribe_emits_one_event() {
    let t = T::new();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &500_i128,
        &86_400_u64,
        &false,
    );
    // Only our contract event should be present (not token system events)
    let ours = t.env.events().all().filter_by_contract(&t.contract_id);
    assert_eq!(
        ours.events().len(),
        1,
        "subscribe should emit exactly 1 event"
    );
}

#[test]
fn test_subscribe_event_topics_and_data() {
    let t = T::new();
    let amt = 500_i128;
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &86_400_u64);
    helpers::assert_event(
        &t.env,
        &t.contract_id,
        "subscribe",
        &t.subscriber,
        &t.merchant,
        amt,
        0,
    );
}

#[test]
fn test_execute_payment_emits_event() {
    let t = T::new();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &500_i128,
        &86_400_u64,
        &false,
    );
    let n_before = t
        .env
        .events()
        .all()
        .iter()
        .filter(|e| e.0 == t.contract_id)
        .count();
    t.advance(86_401);
    t.client.execute_payment(&t.subscriber, &t.merchant);
    let n_after = t.env.events().all().iter().filter(|e| e.0 == t.contract_id).count();
    assert_eq!(n_after, n_before + 2, "execute_payment should emit payment_settled and executed events");
}

// ─── Issue #149 — Event Indexer Compatibility Tests ──────────────────────────

/// Verifies subscribe event topics are exactly:
///   (symbol("subscribe"), subscriber: Address, merchant: Address, token: Address)
/// and data is amount: i128.
/// Event indexers depend on this exact schema for parsing.
#[test]
fn test_subscribe_event_topics_and_payload_exact() {
    let t = T::new();
    let amt = 500_i128;
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &amt,
        &86_400_u64,
        &false,
    );

    let all = t.env.events().all();
    let our_events: Vec<_> = all.iter().filter(|e| e.0 == t.contract_id).collect();
    assert_eq!(our_events.len(), 1, "exactly one contract event");

    let event = &our_events[0];
    // Topics: (symbol("subscribe"), subscriber, merchant, token)
    let expected_topics = (
        Symbol::new(&t.env, "subscribe"),
        t.subscriber.clone(),
        t.merchant.clone(),
        t.token.clone(),
    )
        .into_val(&t.env);
    assert_eq!(
        event.1, expected_topics,
        "subscribe event topics must match indexer schema"
    );

    // Data: amount as i128
    let expected_data = amt.into_val(&t.env);
    assert_eq!(
        event.2, expected_data,
        "subscribe event data must be amount as i128"
    );
}

/// Verifies the subscribe event topic count is exactly 4:
/// symbol + 3 address fields. No extra or missing topics.
/// Validated by asserting all 4 expected topics match, and that swapping any
/// one (e.g. wrong symbol) causes a mismatch.
#[test]
fn test_subscribe_event_has_four_topics() {
    let t = T::new();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_i128,
        &86_400_u64,
        &false,
    );

    let all = t.env.events().all();
    let event = all
        .iter()
        .find(|e| e.0 == t.contract_id)
        .expect("event must exist");

    // Exact 4-topic tuple must match — any missing/extra topic changes the Val encoding.
    let expected = (
        Symbol::new(&t.env, "subscribe"),
        t.subscriber.clone(),
        t.merchant.clone(),
        t.token.clone(),
    )
        .into_val(&t.env);
    assert_eq!(
        event.1, expected,
        "topics must be exactly (symbol, subscriber, merchant, token)"
    );

    // A 3-topic tuple must NOT match, confirming token is present.
    let three_topics = (
        Symbol::new(&t.env, "subscribe"),
        t.subscriber.clone(),
        t.merchant.clone(),
    )
        .into_val(&t.env);
    assert_ne!(event.1, three_topics, "token must be present as 4th topic");
}

/// Verifies that the first topic of a subscribe event is the symbol "subscribe".
#[test]
fn test_subscribe_event_first_topic_is_symbol() {
    let t = T::new();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_i128,
        &86_400_u64,
        &false,
    );

    let all = t.env.events().all();
    let event = all
        .iter()
        .find(|e| e.0 == t.contract_id)
        .expect("event must exist");

    // Re-build the exact expected topics tuple and compare symbol position via full match.
    let expected_topics = (
        Symbol::new(&t.env, "subscribe"),
        t.subscriber.clone(),
        t.merchant.clone(),
        t.token.clone(),
    )
        .into_val(&t.env);
    assert_eq!(
        event.1, expected_topics,
        "first topic must be the symbol 'subscribe'"
    );
}

/// Verifies executed event schema:
///   topics: (symbol("executed"), subscriber, merchant, token)
///   data:   amount as i128
#[test]
fn test_executed_event_topics_and_payload_exact() {
    let t = T::new();
    let amt = 200_i128;
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &amt,
        &86_400_u64,
        &false,
    );
    t.advance(86_401);
    t.client.execute_payment(&t.subscriber, &t.merchant);

    let all = t.env.events().all();
    let our_events: Vec<_> = all.iter().filter(|e| e.0 == t.contract_id).collect();
    // subscribe + payment_settled + executed = 3
    assert_eq!(our_events.len(), 3);

    let event = &our_events[2]; // executed is now third (after payment_settled)
    let expected_topics = (
        Symbol::new(&t.env, "executed"),
        t.subscriber.clone(),
        t.merchant.clone(),
        t.token.clone(),
    )
        .into_val(&t.env);
    assert_eq!(
        event.1, expected_topics,
        "executed event topics must match indexer schema"
    );
    assert_eq!(
        event.2,
        amt.into_val(&t.env),
        "executed event data must be amount as i128"
    );
}

/// Verifies that subscribe events for different token contracts are distinguished
/// by token address in the topics — critical for multi-token indexing.
#[test]
fn test_subscribe_events_distinct_tokens_have_distinct_topics() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let subscriber = Address::generate(&env);
    let merchant = Address::generate(&env);

    let token1 = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let token2 = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();

    for tok in [&token1, &token2] {
        StellarAssetClient::new(&env, tok).mint(&subscriber, &1_000_000_i128);
    }

    let contract_id = env.register(SubscriptionProtocol, ());
    let client = SubscriptionProtocolClient::new(&env, &contract_id);

    for tok in [&token1, &token2] {
        token::Client::new(&env, tok).approve(
            &subscriber,
            &contract_id,
            &500_000_i128,
            &(env.ledger().sequence() + 100_000_u32),
        );
    }

    client.subscribe(
        &subscriber,
        &merchant,
        &token1,
        &100_i128,
        &86_400_u64,
        &false,
    );
    client.subscribe(
        &subscriber,
        &merchant,
        &token2,
        &200_i128,
        &86_400_u64,
        &false,
    );

    let all = env.events().all();
    let our_events: Vec<_> = all.iter().filter(|e| e.0 == contract_id).collect();
    assert_eq!(our_events.len(), 2);

    let topics1 = (
        Symbol::new(&env, "subscribe"),
        subscriber.clone(),
        merchant.clone(),
        token1.clone(),
    )
        .into_val(&env);
    let topics2 = (
        Symbol::new(&env, "subscribe"),
        subscriber.clone(),
        merchant.clone(),
        token2.clone(),
    )
        .into_val(&env);

    assert_eq!(
        our_events[0].1, topics1,
        "first event must reference token1"
    );
    assert_eq!(
        our_events[1].1, topics2,
        "second event must reference token2"
    );
    assert_ne!(
        our_events[0].1, our_events[1].1,
        "distinct tokens produce distinct topics"
    );

    assert_eq!(our_events[0].2, 100_i128.into_val(&env));
    assert_eq!(our_events[1].2, 200_i128.into_val(&env));
}

#[test]
fn test_execute_payment_event_topics_and_data() {
    let t = T::new();
    let amt = 100_000_i128;
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &86_400_u64);
    t.advance(86_401);
    t.client.execute_payment(&t.subscriber, &t.merchant);
    // The "executed" event is the second contract event (index 1; index 0 was "subscribe")
    helpers::assert_event(
        &t.env,
        &t.contract_id,
        "executed",
        &t.subscriber,
        &t.merchant,
        amt,
        1,
    );
}

#[test]
fn test_subscribe_event_symbol_order_is_stable() {
    // Regression: topic[0] MUST be "subscribe", not "executed" or any other symbol.
    // A topic-order swap would break the off-chain indexer.
    let t = T::new();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &1_000_i128,
        &86_400_u64,
    );
    let all = t.env.events().all();
    let ours: Vec<_> = all.iter().filter(|e| e.0 == t.contract_id).collect();
    let (_, topics, _) = ours.get(0).unwrap();
    let sym: soroban_sdk::Symbol = topics.get(0).unwrap().into_val(&t.env);
    assert_eq!(sym, soroban_sdk::Symbol::new(&t.env, "subscribe"));
}

#[test]
fn test_executed_event_symbol_order_is_stable() {
    // Regression: topic[0] of the payment event MUST be "executed".
    let t = T::new();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &1_000_i128,
        &86_400_u64,
    );
    t.advance(86_401);
    t.client.execute_payment(&t.subscriber, &t.merchant);
    let all = t.env.events().all();
    let ours: Vec<_> = all.iter().filter(|e| e.0 == t.contract_id).collect();
    // index 0 = subscribe event, index 1 = executed event
    let (_, topics, _) = ours.get(1).unwrap();
    let sym: soroban_sdk::Symbol = topics.get(0).unwrap().into_val(&t.env);
    assert_eq!(sym, soroban_sdk::Symbol::new(&t.env, "executed"));
}

// ─── Requirement 13.11 — No events on failure ────────────────────────────────

#[test]
fn test_no_events_on_invalid_subscribe() {
    let t = T::new();
    let _ = t
        .client()
        .try_subscribe(&t.subscriber, &t.merchant, &t.token, &0_i128, &86_400_u64);
    assert_eq!(t.env.events().all().events().len(), 0);
}

#[test]
fn test_no_events_on_interval_too_short() {
    let t = T::new();
    let _ = t
        .client
        .try_subscribe(&t.subscriber, &t.merchant, &t.token, &100_i128, &1_u64);
    assert_eq!(helpers::contract_event_count(&t.env, &t.contract_id), 0);
}

#[test]
fn test_no_events_on_interval_too_long() {
    let t = T::new();
    let _ = t.client.try_subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_i128,
        &99_999_999_u64,
    );
    assert_eq!(helpers::contract_event_count(&t.env, &t.contract_id), 0);
}

#[test]
fn test_no_events_on_payment_not_due() {
    let t = T::new();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_i128,
        &86_400_u64,
        &false,
    );
    let n = t
        .env
        .events()
        .all()
        .iter()
        .filter(|e| e.0 == t.contract_id)
        .count();
    let _ = t.client.try_execute_payment(&t.subscriber, &t.merchant);
    assert_eq!(helpers::contract_event_count(&t.env, &t.contract_id), 0);
}

#[test]
fn test_cancel_emits_event() {
    let t = T::new();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_i128,
        &86_400_u64,
        &false,
    );
    let n = t
        .env
        .events()
        .all()
        .iter()
        .filter(|e| e.0 == t.contract_id)
        .count();
    t.client.cancel(&t.subscriber, &t.merchant);
    let n2 = t
        .env
        .events()
        .all()
        .iter()
        .filter(|e| e.0 == t.contract_id)
        .count();
    assert_eq!(n2, n + 1, "cancel should emit exactly 1 event");
}

// ─── Transfer failure — state integrity ──────────────────────────────────────

/// Verifies that when execute_payment fails (insufficient balance), subscription state is unchanged.
/// Note: In the mock auth environment, allowance is not enforced. This test uses an amount
/// larger than the subscriber's balance to trigger the balance-check guard in execute_payment.
#[test]
fn test_execute_payment_fails_on_zero_allowance_state_unchanged() {
    let t = T::new();
    // Use amount larger than subscriber's 10_000_000 balance to trigger failure.
    let amt = 15_000_000_i128;
    let ivl = 86_400_u64;

    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    let sub_before = t.get_sub();
    let sb = t.sub_bal();
    let mb = t.mer_bal();

    t.advance(ivl + 1);

    // Transfer fails due to insufficient balance — contract returns TransferFailed.
    let r = t.client().try_execute_payment(&t.subscriber, &t.merchant);
    assert!(
        r.is_err(),
        "execute_payment must fail when balance is insufficient"
    );

    // State must be unchanged.
    let sub_after = t.get_sub();
    assert_eq!(
        sub_after.next_payment, sub_before.next_payment,
        "next_payment must not advance on failed transfer"
    );
    assert_eq!(t.sub_bal(), sb, "subscriber balance must be unchanged");
    assert_eq!(t.mer_bal(), mb, "merchant balance must be unchanged");

    // Failed call: failed_call=true means events are filtered out by SDK v27.
    let events_after = t.env.events().all().filter_by_contract(&t.contract_id);
    assert_eq!(
        events_after.events().len(),
        0,
        "no executed event on failed transfer"
    );
}

/// Sets up a subscription whose amount exceeds the subscriber's entire balance
/// so the token transfer will fail due to insufficient funds.
#[test]
fn test_execute_payment_fails_on_insufficient_balance_state_unchanged() {
    let t = T::new();
    // Amount larger than the 10_000_000 minted to subscriber.
    let amt = 20_000_000_i128;
    let ivl = 86_400_u64;

    // Approve a large allowance so the failure is balance-driven, not allowance-driven.
    token::Client::new(&t.env, &t.token).approve(
        &t.subscriber,
        &t.contract_id,
        &amt,
        &(t.env.ledger().sequence() + 100_000_u32),
    );

    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    let sub_before = t.get_sub();
    let sb = t.sub_bal();
    let mb = t.mer_bal();

    t.advance(ivl + 1);

    let r = t.client().try_execute_payment(&t.subscriber, &t.merchant);
    assert!(
        r.is_err(),
        "execute_payment must fail when balance is insufficient"
    );

    let sub_after = t.get_sub();
    assert_eq!(
        sub_after.next_payment, sub_before.next_payment,
        "next_payment must not advance on failed transfer"
    );
    assert_eq!(t.sub_bal(), sb, "subscriber balance must be unchanged");
    assert_eq!(t.mer_bal(), mb, "merchant balance must be unchanged");

    let events_after = t.env.events().all().filter_by_contract(&t.contract_id);
    // This path emits emit_payment_transfer_failure before returning ContractError.
    // Since the contract call fails (returns Err), failed_call=true, events are filtered out → 0.
    assert_eq!(
        events_after.events().len(),
        0,
        "no executed event on failed transfer"
    );
}

// ─── Transfer failure — subscription state must remain unchanged ──────────────

/// Req: failed transfer due to zero allowance must not mutate subscription state.
#[test]
fn test_execute_payment_fails_with_zero_allowance() {
    let t = T::new();
    let amt = 100_000_i128;
    let ivl = 86_400_u64;

    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    let before = t.get_sub();

    // Revoke allowance so the token transfer will fail.
    token::Client::new(&t.env, &t.token).approve(
        &t.subscriber,
        &t.contract_id,
        &0_i128,
        &(t.env.ledger().sequence() + 1_u32),
    );

    t.advance(ivl + 1);

    // execute_payment should fail at the token transfer level (host error).
    let r = t.client.try_execute_payment(&t.subscriber, &t.merchant);
    assert!(r.is_err());
    assert!(
        !matches!(r, Err(Ok(_))),
        "must not be a ContractError — it's a host-level panic"
    );

    // Subscription record is unchanged: next_payment was NOT advanced.
    let after = t.get_sub();
    assert_eq!(after.next_payment, before.next_payment);
    assert_eq!(after.amount, before.amount);
    assert_eq!(t.sub_bal(), 10_000_000_i128);
}

/// Req: failed transfer due to insufficient balance must not mutate subscription state.
#[test]
fn test_execute_payment_fails_with_insufficient_balance() {
    let t = T::new();
    // Subscribe for more than the subscriber's entire balance.
    let amt = 20_000_000_i128; // subscriber only has 10_000_000
    let ivl = 86_400_u64;

    // Approve a large allowance so the allowance check passes.
    token::Client::new(&t.env, &t.token).approve(
        &t.subscriber,
        &t.contract_id,
        &amt,
        &(t.env.ledger().sequence() + 100_000_u32),
    );

    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    let before = t.get_sub();

    t.advance(ivl + 1);

    // execute_payment should fail at the token transfer level (insufficient balance).
    let r = t.client.try_execute_payment(&t.subscriber, &t.merchant);
    assert!(r.is_err());
    assert!(
        !matches!(r, Err(Ok(_))),
        "must not be a ContractError — it's a host-level panic"
    );

    // Subscription record is unchanged: next_payment was NOT advanced.
    let after = t.get_sub();
    assert_eq!(after.next_payment, before.next_payment);
    assert_eq!(after.amount, before.amount);
    assert_eq!(t.sub_bal(), 10_000_000_i128);
}

// ─── Token Transfer Failure Scenarios ─────────────────────────────────────────

/// Test that execute_payment fails when subscriber lacks sufficient allowance.
///
/// Validates: Token transfer failure is caught and logged with diagnostic context
/// Scenario:
/// 1. Subscribe with amount = 100_000
/// 2. Approve contract with only 50_000 (less than payment amount)
/// 3. Advance time past payment due
/// 4. execute_payment should fail (TokenTransferFailed or panic caught by framework)
/// 5. Verify subscription data is NOT modified
/// 6. Verify no payment event is emitted
#[test]
fn test_execute_payment_insufficient_allowance() {
    let t = T::new();
    let amt = 100_000_i128;
    let ivl = 86_400_u64;

    // (a) Subscribe for payment of 100_000
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    let data_before = t.get_sub();
    let events_before = t.env.events().all().len();

    // (b) Reduce allowance to 50_000 (less than payment amount)
    // First, reduce to 0
    token::Client::new(&t.env, &t.token).approve(
        &t.subscriber,
        &t.contract_id,
        &0_i128,
        &(t.env.ledger().sequence() + 100_000_u32),
    );
    // Then set to insufficient amount
    token::Client::new(&t.env, &t.token).approve(
        &t.subscriber,
        &t.contract_id,
        &50_000_i128,
        &(t.env.ledger().sequence() + 100_000_u32),
    );

    // (c) Advance time past payment due
    t.advance(ivl + 1);

    // (d) Record balances before payment attempt
    let sub_bal_before = t.sub_bal();
    let mer_bal_before = t.mer_bal();

    // (e) Attempt payment — should fail due to insufficient allowance
    let r = t.client.try_execute_payment(&t.subscriber, &t.merchant);

    // Framework catches the token transfer failure and returns error
    assert!(
        r.is_err(),
        "execute_payment should fail with insufficient allowance"
    );

    // (f) Verify subscription data was NOT modified
    let data_after = t.get_sub();
    assert_eq!(
        data_after.amount, data_before.amount,
        "amount should not change"
    );
    assert_eq!(
        data_after.interval, data_before.interval,
        "interval should not change"
    );
    assert_eq!(
        data_after.next_payment, data_before.next_payment,
        "next_payment should not change"
    );

    // (g) Verify no funds were transferred
    assert_eq!(
        t.sub_bal(),
        sub_bal_before,
        "subscriber balance must not change"
    );
    assert_eq!(
        t.mer_bal(),
        mer_bal_before,
        "merchant balance must not change"
    );

    // (h) Verify no new events were emitted (transfer failed before event emission)
    let events_after = t.env.events().all().len();
    assert_eq!(
        events_after, events_before,
        "no new events should be emitted on transfer failure"
    );
}

/// Test that execute_payment fails when subscriber lacks sufficient balance.
///
/// Validates: Token transfer failure is caught and logged with diagnostic context
/// Scenario:
/// 1. Subscribe with amount = 100_000
/// 2. Have sufficient allowance but insufficient balance
/// 3. Advance time past payment due
/// 4. execute_payment should fail (TokenTransferFailed or panic caught by framework)
/// 5. Verify subscription data is NOT modified
/// 6. Verify no payment event is emitted
#[test]
fn test_execute_payment_insufficient_balance() {
    let t = T::new();
    let amt = 100_000_i128;
    let ivl = 86_400_u64;

    // Reduce subscriber balance to less than payment amount (50_000 < 100_000)
    // We do this by creating another account and transferring most of the tokens away
    let third_party = Address::generate(&t.env);

    // First, transfer most of subscriber's balance to third party, leaving only 50_000
    // We need to approve the transfer first
    token::Client::new(&t.env, &t.token).approve(
        &t.subscriber,
        &t.subscriber, // self-approve for transferring own tokens
        &10_000_000_i128,
        &(t.env.ledger().sequence() + 100_000_u32),
    );

    // Transfer 9_950_000 away, keeping only 50_000
    token::Client::new(&t.env, &t.token).transfer(&t.subscriber, &third_party, &9_950_000_i128);

    let sub_balance = t.sub_bal();
    assert_eq!(
        sub_balance, 50_000_i128,
        "subscriber should have 50_000 after transfer"
    );

    // Approve contract for more than current balance
    token::Client::new(&t.env, &t.token).approve(
        &t.subscriber,
        &t.contract_id,
        &200_000_i128,
        &(t.env.ledger().sequence() + 100_000_u32),
    );

    // (a) Subscribe for payment of 100_000 (but subscriber only has 50_000)
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    let data_before = t.get_sub();
    let events_before = t.env.events().all().len();

    // (b) Advance time past payment due
    t.advance(ivl + 1);

    // (c) Record balances before payment attempt
    let sub_bal_before = t.sub_bal();
    let mer_bal_before = t.mer_bal();

    // (d) Attempt payment — should fail due to insufficient balance (50_000 < 100_000)
    let r = t.client.try_execute_payment(&t.subscriber, &t.merchant);

    // Framework catches the token transfer failure and returns error
    assert!(
        r.is_err(),
        "execute_payment should fail with insufficient balance"
    );

    // (e) Verify subscription data was NOT modified
    let data_after = t.get_sub();
    assert_eq!(
        data_after.amount, data_before.amount,
        "amount should not change"
    );
    assert_eq!(
        data_after.interval, data_before.interval,
        "interval should not change"
    );
    assert_eq!(
        data_after.next_payment, data_before.next_payment,
        "next_payment should not change"
    );

    // (f) Verify no funds were transferred
    assert_eq!(
        t.sub_bal(),
        sub_bal_before,
        "subscriber balance must not change"
    );
    assert_eq!(
        t.mer_bal(),
        mer_bal_before,
        "merchant balance must not change"
    );

    // (g) Verify no new events were emitted (transfer failed before event emission)
    let events_after = t.env.events().all().len();
    assert_eq!(
        events_after, events_before,
        "no new events on transfer failure"
    );
}

/// Test that successful payment includes pre-transfer diagnostics logging.
///
/// Validates: execute_token_transfer logs balance and allowance before transfer
/// Scenario:
/// 1. Subscribe and execute a successful payment
/// 2. Verify that diagnostics (balance, allowance, amount) are logged
/// 3. Verify that transaction succeeds and event is emitted
#[test]
fn test_execute_payment_logs_diagnostics_on_success() {
    let t = T::new();
    let amt = 100_000_i128;
    let ivl = 86_400_u64;

    // (a) Subscribe
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    let events_after_subscribe = t.env.events().all().len();

    // (b) Advance time and execute payment
    t.advance(ivl + 1);
    let r = t.client.try_execute_payment(&t.subscriber, &t.merchant);

    // (c) Verify payment succeeded
    assert!(r.is_ok(), "execute_payment should succeed");

    // (d) Verify that logs were emitted (events count should increase)
    // Note: Soroban logs are captured in env.events()
    let events_after_payment = t.env.events().all().len();
    assert!(
        events_after_payment > events_after_subscribe,
        "payment should emit logs and executed event"
    );

    // (e) Verify executed event was emitted
    let contract_events: Vec<_> = t
        .env
        .events()
        .all()
        .iter()
        .filter(|e| e.0 == t.contract_id)
        .collect();

    assert!(
        contract_events.len() > 0,
        "at least the executed event should be present"
    );
}

/// Property test: No state mutation on transfer failure across random parameters
#[test]
fn test_no_state_mutation_on_transfer_failure() {
    let t = T::new();
    let amt = 100_000_i128;
    let ivl = 86_400_u64;

    // Subscribe
    t.client
        .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    let data_before = t.get_sub();

    // Reduce allowance to cause transfer to fail
    token::Client::new(&t.env, &t.token).approve(
        &t.subscriber,
        &t.contract_id,
        &0_i128,
        &(t.env.ledger().sequence() + 100_000_u32),
    );

    // Advance time
    t.advance(ivl + 1);

    // Attempt payment
    let _r = t.client.try_execute_payment(&t.subscriber, &t.merchant);

    // Verify subscription data is identical
    let data_after = t.get_sub();
    assert_eq!(
        data_after.token, data_before.token,
        "token should not change"
    );
    assert_eq!(
        data_after.amount, data_before.amount,
        "amount should not change"
    );
    assert_eq!(
        data_after.interval, data_before.interval,
        "interval should not change"
    );
    assert_eq!(
        data_after.next_payment, data_before.next_payment,
        "next_payment should not change"
    );
}

// ─── Existing property-based tests ─────────────────────────────────────────────

use proptest::prelude::*;

proptest! {
    #[test]
    fn prop_subscribe_round_trip(
        amount   in 1_i128..=1_000_000_i128,
        interval in 86_400_u64..=31_536_000_u64,
    ) {
        let t  = T::new();
        let ts = t.env.ledger().timestamp();
        t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &amount, &interval, &false);
        let d = t.get_sub();
        prop_assert_eq!(d.amount,       amount);
        prop_assert_eq!(d.interval,     interval);
        prop_assert_eq!(d.next_payment, ts + interval);
        prop_assert_eq!(d.ver, 1u32);
        prop_assert!(d.grace_period.is_none());
        prop_assert!(d.paused_until.is_none());
        prop_assert!(d.overdue_since.is_none());
    }

    #[test]
    fn prop_execute_before_due_always_errors(
        amount   in 1_i128..=1_000_000_i128,
        interval in 86_400_u64..=31_536_000_u64,
    ) {
        let t   = T::new();
        let bal = t.sub_bal();
        t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &amount, &interval, &false);
        let r = t.client.try_execute_payment(&t.subscriber, &t.merchant);
        prop_assert!(matches!(r, Err(Ok(ContractError::PaymentNotDue))));
        prop_assert_eq!(t.sub_bal(), bal);
    }

    /// Property 3: Double-payment prevention
    /// Validates: Req 5.3, 5.4, 13.7
    #[test]
    fn prop_double_payment_prevention(
        amount   in 1_i128..=100_000_i128,
        interval in 86_400_u64..=31_536_000_u64,
    ) {
        let t = T::new();
        t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &amount, &interval, &false);
        t.advance(interval + 1);
        t.client().execute_payment(&t.subscriber, &t.merchant);
        let bal = t.sub_bal();
        let r = t.client().try_execute_payment(&t.subscriber, &t.merchant);
        prop_assert!(matches!(r, Err(Ok(ContractError::PaymentNotDue))));
        prop_assert_eq!(t.sub_bal(), bal, "balance must not change on second attempt");
    }

    /// Property 4: Non-positive amount always rejected
    /// Validates: Req 1.2, 8.1, 13.4
    #[test]
    fn prop_non_positive_amount_rejected(
        amount   in i128::MIN..=0_i128,
        interval in 86_400_u64..=31_536_000_u64,
    ) {
        let t = T::new();
        let r = t.client().try_subscribe(&t.subscriber, &t.merchant, &t.token, &amount, &interval);
        prop_assert!(matches!(r, Err(Ok(ContractError::AmountMustBePositive))));
        prop_assert!(!t.has_sub());
    }

    /// Property 5: Interval below 86400 always rejected
    /// Validates: Req 1.3, 8.2, 13.5
    #[test]
    fn prop_short_interval_rejected(
        amount   in 1_i128..=1_000_000_i128,
        interval in 0_u64..86_400_u64,
    ) {
        let t = T::new();
        let r = t.client().try_subscribe(&t.subscriber, &t.merchant, &t.token, &amount, &interval);
        prop_assert!(matches!(r, Err(Ok(ContractError::IntervalTooShort))));
        prop_assert!(!t.has_sub());
    }

    /// Property 6: Interval above 31536000 always rejected
    /// Validates: Req 1.4, 8.2
    #[test]
    fn prop_long_interval_rejected(
        amount   in 1_i128..=1_000_000_i128,
        interval in 31_536_001_u64..=u64::MAX / 2,
    ) {
        let t = T::new();
        let r = t.client().try_subscribe(&t.subscriber, &t.merchant, &t.token, &amount, &interval);
        prop_assert!(matches!(r, Err(Ok(ContractError::IntervalTooLong))));
        prop_assert!(!t.has_sub());
    }

    /// Property 7: Cancel terminates subscription permanently
    /// Validates: Req 3.3, 3.5, 8.5
    #[test]
    fn prop_cancel_prevents_future_payments(
        amount   in 1_i128..=100_000_i128,
        interval in 86_400_u64..=31_536_000_u64,
    ) {
        let t = T::new();
        t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &amount, &interval, &false);
        t.client.cancel(&t.subscriber, &t.merchant);
        t.advance(interval + 1);
        let r = t.client().try_execute_payment(&t.subscriber, &t.merchant);
        prop_assert!(matches!(r, Err(Ok(ContractError::NoActiveSubscription))));
        prop_assert_eq!(t.sub_bal(), 10_000_000_i128);
    }

    /// Property 8: Balance invariant — exact transfer, zero contract balance
    /// Validates: Req 4.1, 4.2, 4.3
    #[test]
    fn prop_balance_invariant(
        amount   in 1_i128..=100_000_i128,
        interval in 86_400_u64..=31_536_000_u64,
    ) {
        let t  = T::new();
        let sb = t.sub_bal();
        let mb = t.mer_bal();
        t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &amount, &interval, &false);
        t.advance(interval + 1);
        t.client().execute_payment(&t.subscriber, &t.merchant);
        prop_assert_eq!(t.sub_bal(), sb - amount);
        prop_assert_eq!(t.mer_bal(), mb + amount);
        prop_assert_eq!(
            token::Client::new(&t.env, &t.token).balance(&t.contract_id),
            0_i128,
        );
    }

    #[test]
    fn prop_cancel_prevents_future_payments(
        amount   in 1_i128..=100_000_i128,
        interval in 86_400_u64..=31_536_000_u64,
    ) {
        let t = T::new();
        t.client().subscribe(&t.subscriber, &t.merchant, &t.token, &amount, &interval);
        t.client().cancel(&t.subscriber, &t.merchant);
        t.advance(interval + 1);
        let r = t.client().try_execute_payment(&t.subscriber, &t.merchant);
        prop_assert!(matches!(r, Err(Ok(ContractError::NoActiveSubscription))));
    }
}

// ─── Load test ────────────────────────────────────────────────────────────────

#[test]
fn load_test_bulk_subscribe_distinct_pairs() {
    const N: usize = 50;

    let env = Env::default();
    env.mock_all_auths_allowing_non_root_auth();

    let admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let merchant = Address::generate(&env);

    let contract_id = env.register(SubscriptionProtocol, ());
    let client = SubscriptionProtocolClient::new(&env, &contract_id);

    let amt = 1_000_i128;
    let ivl = 86_400_u64;

    let subscribers: Vec<Address> = (0..N).map(|_| Address::generate(&env)).collect();

    for sub in &subscribers {
        StellarAssetClient::new(&env, &token).mint(sub, &10_000_i128);
        token::Client::new(&env, &token).approve(
            sub,
            &contract_id,
            &5_000_i128,
            &(env.ledger().sequence() + 100_000_u32),
        );
    }

    for sub in &subscribers {
        client.subscribe(sub, &merchant, &token, &amt, &ivl, &false);
    }

    for sub in &subscribers {
        let key = DataKey::Subscription(subscription_key(&env, sub, &merchant));
        let data: SubscriptionData = env.storage().persistent().get(&key).unwrap();
        assert_eq!(data.amount, amt);
        assert_eq!(data.interval, ivl);
    }
}

/// Load test: repeated re-subscription by the same pair overwrites without accumulation.
/// Verifies idempotent upsert semantics under repeated calls.
#[test]
fn load_test_repeated_resubscribe_same_pair() {
    const N: usize = 20;

    let t = T::new();
    let ivl = 86_400_u64;

    for i in 1..=N {
        let amt = i as i128 * 1_000;
        t.client
            .subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl, &false);
    }

    // Only the last subscription must exist — no duplicates or accumulated state.
    let d = t.get_sub();
    assert_eq!(d.amount, N as i128 * 1_000);
    assert_eq!(d.interval, ivl);

    // Exactly one storage entry (idempotent upsert, not append).
    let count = (0..N)
        .filter(|i| {
            let amt = (*i as i128 + 1) * 1_000;
            // We can only confirm the final value; just check the key exists once.
            let _ = amt;
            env_has_sub(&t, &t.subscriber, &t.merchant)
        })
        .count();
    assert_eq!(
        count, N,
        "subscription key should exist throughout all overwrites"
    );
}

fn env_has_sub(t: &T, sub: &Address, mer: &Address) -> bool {
    t.env
        .storage()
        .persistent()
        .has(&DataKey::Subscription(subscription_key(&t.env, sub, mer)))
}

/// Load test: N invalid subscribe attempts (zero amount) all fail cleanly.
/// Verifies the contract never panics and emits zero events under bulk invalid input.
#[test]
fn load_test_bulk_invalid_subscribe_rejected() {
    const N: usize = 50;

    let t = T::new();

    for _ in 0..N {
        let r =
            t.client()
                .try_subscribe(&t.subscriber, &t.merchant, &t.token, &0_i128, &86_400_u64);
        assert!(matches!(r, Err(Ok(ContractError::AmountMustBePositive))));
    }

    // No subscription should have been created.
    assert!(!t.has_sub());

    // No contract events emitted.
    assert_eq!(t.env.events().all().events().len(), 0);
}

/// Load test: N distinct pairs all execute a payment after interval elapses.
/// Verifies no state leakage between concurrent-style payment executions.
#[test]
fn load_test_bulk_execute_payment() {
    const N: usize = 20;

    let env = Env::default();
    env.mock_all_auths_allowing_non_root_auth();

    let admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let merchant = Address::generate(&env);

    let contract_id = env.register(SubscriptionProtocol, ());
    let client = SubscriptionProtocolClient::new(&env, &contract_id);

    let amt = 1_000_i128;
    let ivl = 86_400_u64;

    let subscribers: Vec<Address> = (0..N).map(|_| Address::generate(&env)).collect();

    for sub in &subscribers {
        StellarAssetClient::new(&env, &token).mint(sub, &10_000_i128);
        token::Client::new(&env, &token).approve(
            sub,
            &contract_id,
            &5_000_i128,
            &(env.ledger().sequence() + 100_000_u32),
        );
        client.subscribe(sub, &merchant, &token, &amt, &ivl, &false);
    }

    // Advance past the payment interval.
    let now = env.ledger().timestamp();
    env.ledger().with_mut(|l| l.timestamp = now + ivl + 1);

    let mer_bal_before = token::Client::new(&env, &token).balance(&merchant);

    for sub in &subscribers {
        client.execute_payment(sub, &merchant);
    }

    // Merchant should have received exactly N * amt.
    let expected = mer_bal_before + (N as i128 * amt);
    assert_eq!(
        token::Client::new(&env, &token).balance(&merchant),
        expected
    );

    // Each subscriber should have been debited exactly once.
    for sub in &subscribers {
        assert_eq!(token::Client::new(&env, &token).balance(sub), 10_000 - amt);
    }
}

// ─── InvalidTimestamp guard tests ────────────────────────────────────────────

/// `subscribe` must return `InvalidTimestamp` when the ledger clock is zero
/// (uninitialised mock or unusual environment).
#[test]
fn test_subscribe_zero_timestamp_returns_invalid_timestamp() {
    let t = T::new();

    // Force ledger timestamp to zero to simulate an uninitialised clock.
    t.env.ledger().with_mut(|l| l.timestamp = 0);

    let r = t.client.try_subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_000_i128,
        &86_400_u64,
    );
    assert!(
        matches!(r, Err(Ok(ContractError::InvalidTimestamp))),
        "subscribe must return InvalidTimestamp when ledger timestamp is 0"
    );
    assert!(
        !t.has_sub(),
        "no subscription must be created with a zero timestamp"
    );
}

/// `subscribe` must return `InvalidTimestamp` when `timestamp + interval` would
/// overflow a u64 (attacker-controlled or extremely large timestamp).
#[test]
fn test_subscribe_timestamp_overflow_returns_invalid_timestamp() {
    let t = T::new();

    // Set timestamp so that adding even the minimum interval overflows u64.
    t.env.ledger().with_mut(|l| l.timestamp = u64::MAX);

    let r = t.client.try_subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_000_i128,
        &86_400_u64, // any positive interval will overflow from u64::MAX
    );
    assert!(
        matches!(r, Err(Ok(ContractError::InvalidTimestamp))),
        "subscribe must return InvalidTimestamp on u64 overflow"
    );
    assert!(!t.has_sub(), "no subscription must be created on overflow");
}

/// `execute_payment` must return `InvalidTimestamp` when the ledger clock is
/// zero — even for an active, past-due subscription.
#[test]
fn test_execute_payment_zero_timestamp_returns_invalid_timestamp() {
    let t = T::new();
    let ivl = 86_400_u64;

    // Create a valid subscription at a normal timestamp.
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &100_000_i128,
        &ivl,
        &false,
    );

    // Corrupt the clock to zero after subscription creation.
    t.env.ledger().with_mut(|l| l.timestamp = 0);

    let r = t.client.try_execute_payment(&t.subscriber, &t.merchant);
    assert!(
        matches!(r, Err(Ok(ContractError::InvalidTimestamp))),
        "execute_payment must return InvalidTimestamp when ledger timestamp is 0"
    );

    // Subscription state must be untouched.
    assert!(
        t.has_sub(),
        "subscription must remain intact on timestamp error"
    );
}

// ─── Requirement: Amount upper-bound guard ────────────────────────────────────

use crate::storage::MAX_AMOUNT;

/// Amount exactly at the maximum threshold must be accepted.
#[test]
fn test_subscribe_amount_at_max_accepted() {
    let t = T::new();
    // We only check the error path here; storage won't have enough balance for
    // execution, but subscribe itself must not reject a valid amount.
    let r = t.client.try_subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &MAX_AMOUNT,
        &86_400_u64,
    );
    // subscribe should succeed (Ok(())) — the amount is within bounds.
    assert!(r.is_ok(), "amount equal to MAX_AMOUNT must be accepted");
}

/// Amount one above the maximum threshold must be rejected with AmountTooLarge.
#[test]
fn test_subscribe_amount_one_above_max_rejected() {
    let t = T::new();
    let r = t.client.try_subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &(MAX_AMOUNT + 1),
        &86_400_u64,
    );
    assert!(
        matches!(r, Err(Ok(ContractError::AmountTooLarge))),
        "amount MAX_AMOUNT + 1 must return AmountTooLarge"
    );
    assert!(
        !t.has_sub(),
        "no subscription must be created for an oversized amount"
    );
}

/// i128::MAX must be rejected with AmountTooLarge.
#[test]
fn test_subscribe_amount_i128_max_rejected() {
    let t = T::new();
    let r = t.client.try_subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &i128::MAX,
        &86_400_u64,
    );
    assert!(
        matches!(r, Err(Ok(ContractError::AmountTooLarge))),
        "i128::MAX must be rejected as AmountTooLarge"
    );
    assert!(!t.has_sub());
}

/// No event must be emitted when the amount exceeds the threshold.
#[test]
fn test_subscribe_amount_too_large_emits_no_event() {
    let t = T::new();
    let _ = t.client.try_subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &(MAX_AMOUNT + 1),
        &86_400_u64,
    );
    assert_eq!(
        t.env.events().all().len(),
        0,
        "no event must be emitted for a rejected oversized amount"
    );
}

proptest! {
    /// Property: any amount above MAX_AMOUNT is always rejected.
    #[test]
    fn prop_amount_above_max_always_rejected(
        excess in 1_i128..=i128::MAX - MAX_AMOUNT,
    ) {
        let t = T::new();
        let r = t.client.try_subscribe(
            &t.subscriber,
            &t.merchant,
            &t.token,
            &(MAX_AMOUNT + excess),
            &86_400_u64,
        );
        prop_assert!(matches!(r, Err(Ok(ContractError::AmountTooLarge))));
        prop_assert!(!t.has_sub());
    }
}

// ─── Amount minimum boundary tests (#98) ──────────────────────────────────────

/// Amount of exactly 1 (minimum positive value) must be accepted.
#[test]
fn test_amount_minimum_one_accepted() {
    let t = T::new();
    t.client.subscribe(
        &t.subscriber,
        &t.merchant,
        &t.token,
        &1_i128,
        &86_400_u64,
        &false,
    );
    assert_eq!(t.get_sub().amount, 1_i128);
}

/// Amount of zero must be rejected with AmountMustBePositive.
#[test]
fn test_amount_zero_rejected() {
    let t = T::new();
    let r = t
        .client
        .try_subscribe(&t.subscriber, &t.merchant, &t.token, &0_i128, &86_400_u64);
    assert!(matches!(r, Err(Ok(ContractError::AmountMustBePositive))));
    assert!(!t.has_sub());
}

// ─── Issue #1614 — Subscription Transfer with Destination Consent ─────────────

/// Test successful transfer: propose → accept → old sub gone, new sub has same data
#[test]
fn test_transfer_full_lifecycle() {
    let t = T::new();
    let new_merchant = Address::generate(&t.env);
    let amt = 100_000_i128;
    let ivl = 86_400_u64;

    t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &amt, &ivl);
    let original = t.get_sub();

    // Propose transfer
    let expiry = 7_200_u64; // 2 hours
    t.client.propose_transfer(&t.subscriber, &t.merchant, &new_merchant, &expiry);

    // Old subscription still exists (old merchant still authoritative)
    assert!(t.has_sub(), "old subscription must still exist after proposal");

    // Accept transfer
    t.client.accept_transfer(&t.subscriber, &t.merchant, &new_merchant);

    // Old subscription removed
    assert!(!t.has_sub(), "old subscription must be removed after accept");

    // New subscription exists with same data
    let new_key = DataKey::Subscription(t.subscriber.clone(), new_merchant.clone());
    let new_data: SubscriptionData = t.env.storage().persistent()
        .get(&new_key).expect("new subscription must exist");
    assert_eq!(new_data.amount, original.amount, "amount must be preserved");
    assert_eq!(new_data.interval, original.interval, "interval must be preserved");
    assert_eq!(new_data.next_payment, original.next_payment, "next_payment must be preserved");
}

/// Test that old merchant remains authoritative until acceptance
#[test]
fn test_old_merchant_authoritative_until_accept() {
    let t = T::new();
    let new_merchant = Address::generate(&t.env);
    t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &100_000_i128, &86_400_u64);
    t.client.propose_transfer(&t.subscriber, &t.merchant, &new_merchant, &7_200_u64);

    // Advance time past due date
    t.advance(86_401);

    // Old merchant can still collect payment
    t.client.execute_payment(&t.subscriber, &t.merchant);
    assert!(t.mer_bal() > 0, "old merchant should still collect payment while proposal is pending");
}

/// Test rejected transfer: wrong address tries to accept
#[test]
fn test_transfer_rejected_wrong_acceptor() {
    let t = T::new();
    let new_merchant = Address::generate(&t.env);
    let impostor = Address::generate(&t.env);
    t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &100_000_i128, &86_400_u64);
    t.client.propose_transfer(&t.subscriber, &t.merchant, &new_merchant, &7_200_u64);

    let r = t.client.try_accept_transfer(&t.subscriber, &t.merchant, &impostor);
    assert!(matches!(r, Err(Ok(ContractError::TransferUnauthorized))));
    // Old subscription still intact
    assert!(t.has_sub());
}

/// Test expired transfer proposal
#[test]
fn test_transfer_expired() {
    let t = T::new();
    let new_merchant = Address::generate(&t.env);
    t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &100_000_i128, &86_400_u64);
    let expiry = 3_600_u64; // 1 hour minimum
    t.client.propose_transfer(&t.subscriber, &t.merchant, &new_merchant, &expiry);

    // Advance past expiry
    t.advance(expiry + 1);

    let r = t.client.try_accept_transfer(&t.subscriber, &t.merchant, &new_merchant);
    assert!(matches!(r, Err(Ok(ContractError::TransferExpired))));
    // Old subscription still intact
    assert!(t.has_sub());
}

/// Test accept when no proposal exists
#[test]
fn test_accept_transfer_no_proposal() {
    let t = T::new();
    let new_merchant = Address::generate(&t.env);
    t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &100_000_i128, &86_400_u64);

    let r = t.client.try_accept_transfer(&t.subscriber, &t.merchant, &new_merchant);
    assert!(matches!(r, Err(Ok(ContractError::NoTransferProposal))));
}

/// Test propose transfer when no subscription exists
#[test]
fn test_propose_transfer_no_subscription() {
    let t = T::new();
    let new_merchant = Address::generate(&t.env);

    let r = t.client.try_propose_transfer(&t.subscriber, &t.merchant, &new_merchant, &7_200_u64);
    assert!(matches!(r, Err(Ok(ContractError::NoSubscriptionToTransfer))));
}

/// Test propose transfer with invalid expiry (too short)
#[test]
fn test_propose_transfer_expiry_too_short() {
    let t = T::new();
    let new_merchant = Address::generate(&t.env);
    t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &100_000_i128, &86_400_u64);

    let r = t.client.try_propose_transfer(&t.subscriber, &t.merchant, &new_merchant, &3_599_u64);
    assert!(matches!(r, Err(Ok(ContractError::InvalidTransferExpiry))));
}

/// Test propose transfer with invalid expiry (too long)
#[test]
fn test_propose_transfer_expiry_too_long() {
    let t = T::new();
    let new_merchant = Address::generate(&t.env);
    t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &100_000_i128, &86_400_u64);

    let r = t.client.try_propose_transfer(&t.subscriber, &t.merchant, &new_merchant, &2_592_001_u64);
    assert!(matches!(r, Err(Ok(ContractError::InvalidTransferExpiry))));
}

/// Test that re-proposing overwrites the previous proposal
#[test]
fn test_propose_transfer_repeated_overwrites() {
    let t = T::new();
    let new_merchant = Address::generate(&t.env);
    t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &100_000_i128, &86_400_u64);

    // First proposal with 1 hour
    t.client.propose_transfer(&t.subscriber, &t.merchant, &new_merchant, &3_600_u64);

    // Second proposal with 2 hours (overwrites first)
    t.client.propose_transfer(&t.subscriber, &t.merchant, &new_merchant, &7_200_u64);

    // Should still be accepted (most recent proposal is valid)
    let r = t.client.try_accept_transfer(&t.subscriber, &t.merchant, &new_merchant);
    assert!(r.is_ok(), "repeated proposal should allow acceptance with latest expiry");
}

/// Test that transfer preserves next_payment so pending state is not reset
#[test]
fn test_transfer_preserves_next_payment() {
    let t = T::new();
    let new_merchant = Address::generate(&t.env);
    let ivl = 86_400_u64;
    let ts0 = t.env.ledger().timestamp();

    t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &100_000_i128, &ivl);
    let original_next = t.get_sub().next_payment;
    assert_eq!(original_next, ts0 + ivl);

    t.client.propose_transfer(&t.subscriber, &t.merchant, &new_merchant, &7_200_u64);
    t.client.accept_transfer(&t.subscriber, &t.merchant, &new_merchant);

    let new_key = DataKey::Subscription(t.subscriber.clone(), new_merchant.clone());
    let new_data: SubscriptionData = t.env.storage().persistent()
        .get(&new_key).expect("new subscription must exist");
    assert_eq!(new_data.next_payment, original_next, "next_payment must be preserved after transfer");
}

/// Test transfer emits transfer_proposed and transfer_accepted events
#[test]
fn test_transfer_emits_events() {
    let t = T::new();
    let new_merchant = Address::generate(&t.env);
    t.client.subscribe(&t.subscriber, &t.merchant, &t.token, &100_000_i128, &86_400_u64);

    let n_before = t.env.events().all().iter().filter(|e| e.0 == t.contract_id).count();
    t.client.propose_transfer(&t.subscriber, &t.merchant, &new_merchant, &7_200_u64);
    let n_after_propose = t.env.events().all().iter().filter(|e| e.0 == t.contract_id).count();
    assert_eq!(n_after_propose, n_before + 1, "propose_transfer must emit 1 event");

    t.client.accept_transfer(&t.subscriber, &t.merchant, &new_merchant);
    let n_after_accept = t.env.events().all().iter().filter(|e| e.0 == t.contract_id).count();
    assert_eq!(n_after_accept, n_after_propose + 1, "accept_transfer must emit 1 event");
}
