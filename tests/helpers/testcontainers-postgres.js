/*
  Spins up a Postgres container for integration tests using Testcontainers and
  always points the tests at it, whatever the environment says.
*/
const { GenericContainer, Wait } = require('testcontainers')

let container

before(async function () {
  this.timeout(120_000)
  container = await new GenericContainer('postgres:17')
    .withEnvironment({ POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'onehitter_test' })
    .withExposedPorts(5432)
    // Logged twice: once for the init server, once when really ready
    .withWaitStrategy(Wait.forLogMessage(/ready to accept connections/, 2))
    .start()
  process.env.OTP_POSTGRES_CONNECTION =
    `postgres://postgres:test@${container.getHost()}:${container.getMappedPort(5432)}/onehitter_test`
  process.env.ONEHITTER_TEST_ALLOW_REMOTE_DB = 'true'
})

after(async function () {
  this.timeout(60_000)
  if (container) await container.stop()
})
