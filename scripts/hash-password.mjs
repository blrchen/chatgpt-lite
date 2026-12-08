#!/usr/bin/env node
import crypto from 'node:crypto'
import readline from 'node:readline'

const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 }
const KEY_LENGTH_BYTES = 64

function hashPassword(password) {
  const salt = crypto.randomBytes(16)
  const derived = crypto.scryptSync(password, salt, KEY_LENGTH_BYTES, SCRYPT_OPTIONS)
  return `scrypt:${salt.toString('hex')}:${derived.toString('hex')}`
}

async function readPasswordFromStdin() {
  if (!process.stdin.isTTY) {
    const chunks = []
    for await (const chunk of process.stdin) {
      chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '')
  }

  return await new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stderr,
      terminal: true
    })

    rl._writeToOutput = function writeMasked(str) {
      if (str.includes('Enter password:')) {
        rl.output.write(str)
      }
    }

    rl.question('Enter password: ', (answer) => {
      rl.output.write('\n')
      rl.close()
      resolve(answer)
    })
  })
}

const password = await readPasswordFromStdin()
if (!password || password.length < 8) {
  console.error('Error: Password must be at least 8 characters long.')
  process.exit(1)
}

process.stdout.write(`APP_AUTH_PASSWORD_HASH=${hashPassword(password)}\n`)
