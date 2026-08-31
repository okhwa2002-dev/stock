import { SymbolSearch } from '../components/SymbolSearch'
import { WatchlistTable } from '../components/WatchlistTable'

export default function Home() {
  return (
    <main className="page">
      <h1>관심종목</h1>
      <SymbolSearch />
      <WatchlistTable />
    </main>
  )
}
