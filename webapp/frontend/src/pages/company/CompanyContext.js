import { createContext, useContext } from 'react'

// Company data shared by the brief page and the deep-dive sections that were
// formerly separate routed tabs. A plain context (not <Outlet context>) so one
// route can serve /c/MU and /c/MU/valuation without remounting the page.
export const CompanyContext = createContext(null)
export const useCompany = () => useContext(CompanyContext)
