import { generateSealKeypair } from '../sdk/seal.js';
const kp = await generateSealKeypair();
console.log('SEAL_PUBLIC_KEY=' + kp.publicKey);
console.log('SEAL_PRIVATE_JWK=' + JSON.stringify(kp.privateJwk));
