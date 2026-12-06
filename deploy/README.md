# Deploy · Sepolia

Deployer account (OpenZeppelin, created with `sncast account create --network sepolia --name noir-owner --type oz`):

    0x0395b3769e13ffbbd1332ee2214ada65242ac620200bd6a0d8a10c07451230bd

Needs ~0.04 STRK on Sepolia before `sncast account deploy --network sepolia --name noir-owner`.
Faucets: https://starknet-faucet.vercel.app · https://blastapi.io/faucets/starknet-sepolia-strk

Then, from `contracts/`:

    sncast --account noir-owner declare --contract-name MockShieldedToken --network sepolia
    sncast --account noir-owner declare --contract-name MockOracle --network sepolia
    sncast --account noir-owner declare --contract-name NoirSettlement --network sepolia
    # deploy mocks (two tokens, one oracle at the STRK/USDC mid), then:
    sncast --account noir-owner deploy --class-hash <NoirSettlement> --network sepolia \
      --constructor-calldata <owner> <operator> <oracle> <treasury> 50 60 0
    sncast --account noir-owner invoke --contract-address <settlement> --function register_pair \
      --calldata <base> <quote> --network sepolia

Keys live in ~/.starknet_accounts/starknet_open_zeppelin_accounts.json (not in the repo).
