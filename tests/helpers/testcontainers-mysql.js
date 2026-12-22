/*
  Spins up MySQL, or MariaDB with MYSQL_IMAGE=mariadb:11, using Testcontainers
  and always points the tests at it, whatever the environment says.
*/
const { GenericContainer, Wait } = require('testcontainers')
const mysql = require('mysql2/promise')

let container

before(async function () {
  this.timeout(180_000)
  container = await new GenericContainer(process.env.MYSQL_IMAGE || 'mysql:8.4')
    // Both images read the MYSQL_ names
    .withEnvironment({ MYSQL_ROOT_PASSWORD: 'test', MYSQL_DATABASE: 'onehitter_test' })
    .withExposedPorts(3306)
    .withWaitStrategy(Wait.forListeningPorts())
    .withStartupTimeout(120_000)
    .start()
  const uri = `mysql://root:test@${container.getHost()}:${container.getMappedPort(3306)}/onehitter_test` +
    // The container is local and has no TLS set up; do not do this in production
    '?allowPublicKeyRetrieval=true'

  // The port opens before the server accepts logins
  for (let i = 0; ; i++) {
    try {
      const c = await mysql.createConnection(uri)
      await c.end()
      break
    } catch (err) {
      const starting = ['ECONNREFUSED', 'ECONNRESET', 'PROTOCOL_CONNECTION_LOST', 'ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR'].includes(err.code)
      if (!starting || i >= 120) throw err
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  process.env.OTP_MYSQL_CONNECTION = uri
  process.env.ONEHITTER_TEST_ALLOW_REMOTE_DB = 'true'
})

after(async function () {
  this.timeout(60_000)
  if (container) await container.stop()
})
