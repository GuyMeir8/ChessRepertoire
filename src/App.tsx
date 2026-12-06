import { useEffect, useState } from 'react'
import Editor from './components/Editor'
import FileList from './components/FileList'
import { requestPersistentStorage } from './model/db'

// Remember the open file so a page refresh returns to it.
const OPEN_FILE_KEY = 'openFileId'

function App() {
  const [openFileId, setOpenFileId] = useState<string | null>(() => localStorage.getItem(OPEN_FILE_KEY))

  useEffect(() => {
    requestPersistentStorage()
  }, [])

  useEffect(() => {
    if (openFileId) localStorage.setItem(OPEN_FILE_KEY, openFileId)
    else localStorage.removeItem(OPEN_FILE_KEY)
  }, [openFileId])

  if (openFileId) {
    return <Editor key={openFileId} fileId={openFileId} onBack={() => setOpenFileId(null)} />
  }
  return <FileList onOpen={setOpenFileId} />
}

export default App
