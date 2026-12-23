//! Randomized subscription lifecycle invariants for merchant indexes and rosters.
#[cfg(test)]
mod lifecycle_property_tests {
    use proptest::prelude::*;
    use soroban_sdk::{testutils::Address as _, token::{self, StellarAssetClient}, Address, Env};

    use crate::SubscriptionProtocol;

    proptest! {
        #[test]
        fn index_and_roster_match_active_lifecycle(actions in proptest::collection::vec(any::<u8>(), 1..80)) {
            let env = Env::default();
            env.mock_all_auths();
            env.ledger().with_mut(|ledger| ledger.timestamp = 1_700_000_000);
            let admin = Address::generate(&env);
            let subscriber = Address::generate(&env);
            let merchant = Address::generate(&env);
            let token = env.register_stellar_asset_contract_v2(admin).address();
            StellarAssetClient::new(&env, &token).mint(&subscriber, &1_000_000_000_i128);
            let contract_id = env.register(SubscriptionProtocol, ());
            let client = crate::SubscriptionProtocolClient::new(&env, &contract_id);
            token::Client::new(&env, &token).approve(&subscriber, &contract_id, &1_000_000_000_i128, &1_000_000_u32);

            let mut active = false;
            for action in actions {
                match action % 3 {
                    0 if !active => {
                        client.subscribe(&subscriber, &merchant, &token, &1_000_i128, &86_400_u64, &false, &None);
                        active = true;
                    }
                    0 => {
                        // Re-subscription of the same pair must not duplicate either derived collection.
                        client.subscribe(&subscriber, &merchant, &token, &2_000_i128, &86_400_u64, &false, &None);
                    }
                    1 if active => client.update_subscription(&subscriber, &merchant, &3_000_i128, &172_800_u64),
                    2 if active => { client.cancel(&subscriber, &merchant); active = false; }
                    _ => {}
                }

                let expected = if active { 1 } else { 0 };
                prop_assert_eq!(client.get_merchant_subscription_keys(&merchant).len(), expected);
                prop_assert_eq!(client.get_merchant_subscriptions(&merchant).len(), expected);
                prop_assert_eq!(client.get_subscription_count(&merchant), expected);
            }
        }
    }
}
