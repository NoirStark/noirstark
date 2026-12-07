//! Test doubles: a shielded token with ERC-20 bookkeeping, a fixed oracle, and an
//! account that accepts a configured signature. Used by the devnet scripts.
#[starknet::contract]
pub mod MockShieldedToken {
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use starknet::{ContractAddress, get_caller_address};
    use crate::interfaces::IShieldedToken;

    #[storage]
    struct Storage {
        balances: Map<ContractAddress, u256>,
        allowances: Map<(ContractAddress, ContractAddress), u256>,
    }

    #[external(v0)]
    fn mint(ref self: ContractState, to: ContractAddress, amount: u256) {
        self.balances.write(to, self.balances.read(to) + amount);
    }

    #[abi(embed_v0)]
    impl Erc20Impl of crate::interfaces::IERC20Transfer<ContractState> {
        fn transfer_from(
            ref self: ContractState,
            sender: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) -> bool {
            let spender = get_caller_address();
            let allowed = self.allowances.read((sender, spender));
            assert(allowed >= amount, 'MOCK: allowance');
            self.allowances.write((sender, spender), allowed - amount);
            let bal = self.balances.read(sender);
            assert(bal >= amount, 'MOCK: balance');
            self.balances.write(sender, bal - amount);
            self.balances.write(recipient, self.balances.read(recipient) + amount);
            true
        }
        fn balance_of(self: @ContractState, account: ContractAddress) -> u256 {
            self.balances.read(account)
        }
        fn allowance(self: @ContractState, owner: ContractAddress, spender: ContractAddress) -> u256 {
            self.allowances.read((owner, spender))
        }
    }

    #[abi(embed_v0)]
    impl Impl of IShieldedToken<ContractState> {
        fn shielded_transfer_from(
            ref self: ContractState,
            sender: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) -> bool {
            let spender = get_caller_address();
            let allowed = self.allowances.read((sender, spender));
            assert(allowed >= amount, 'MOCK: allowance');
            self.allowances.write((sender, spender), allowed - amount);
            let bal = self.balances.read(sender);
            assert(bal >= amount, 'MOCK: balance');
            self.balances.write(sender, bal - amount);
            self.balances.write(recipient, self.balances.read(recipient) + amount);
            true
        }

        fn shielded_balance_of(self: @ContractState, account: ContractAddress) -> u256 {
            self.balances.read(account)
        }

        fn shielded_approve(ref self: ContractState, spender: ContractAddress, amount: u256) -> bool {
            self.allowances.write((get_caller_address(), spender), amount);
            true
        }
    }
}

#[starknet::contract]
pub mod MockOracle {
    use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};
    use starknet::ContractAddress;
    use crate::interfaces::IEkuboOracle;

    #[storage]
    struct Storage {
        price: u256,
    }

    #[constructor]
    fn constructor(ref self: ContractState, price: u256) {
        self.price.write(price);
    }

    #[external(v0)]
    fn set_price(ref self: ContractState, price: u256) {
        self.price.write(price);
    }

    #[abi(embed_v0)]
    impl Impl of IEkuboOracle<ContractState> {
        fn get_price_x128_over_last(
            self: @ContractState, base_token: ContractAddress, quote_token: ContractAddress, period: u64,
        ) -> u256 {
            self.price.read()
        }
    }
}

#[starknet::contract]
pub mod MockAccount {
    use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};
    use crate::interfaces::ISRC6;

    #[storage]
    struct Storage {
        secret: felt252,
    }

    #[constructor]
    fn constructor(ref self: ContractState, secret: felt252) {
        self.secret.write(secret);
    }

    #[abi(embed_v0)]
    impl Impl of ISRC6<ContractState> {
        fn is_valid_signature(
            self: @ContractState, hash: felt252, signature: Array<felt252>,
        ) -> felt252 {
            if signature.len() == 1 && *signature.at(0) == self.secret.read() {
                'VALID'
            } else {
                0
            }
        }
    }
}
