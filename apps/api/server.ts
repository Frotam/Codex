import { platform } from './app'

const port = Number(process.env.PORT || 4000)
const service = platform(process.env.DB_PATH || 'var/sidhant.sqlite')
service.server.listen(port, '127.0.0.1', () => {
  console.log('Sidhant running at http://127.0.0.1:' + port)
})
process.once('SIGINT', service.close)
process.once('SIGTERM', service.close)
