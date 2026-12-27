import { CLUSTER_THEME_IDS, CLUSTER_THEMES, CLUSTER_VIEW_NAMES, CLUSTER_VIEWS, type ClusterTheme } from '../../shared/host'
import { notify } from './notice'
import { useCabin } from './store'

/** The instrument cluster's next view, as its key and the voice assistant ask for it; on again, if it was off. */
export function nextClusterView(): void {
  const { cluster, setCluster, clusterView, setClusterView } = useCabin.getState()
  if (!cluster) {
    setCluster(true)
    notify('TruckPlay instrument cluster on')
    return
  }
  const next = CLUSTER_VIEWS[(CLUSTER_VIEWS.indexOf(clusterView) + 1) % CLUSTER_VIEWS.length]
  setClusterView(next)
  notify(`Cluster: ${CLUSTER_VIEW_NAMES[next]}`)
}

/** The cluster in another theme: `null`, the next. Its name. */
export function changeClusterTheme(theme: ClusterTheme | null): string {
  const { setCluster, clusterTheme, setClusterTheme } = useCabin.getState()
  const next = theme ?? CLUSTER_THEME_IDS[(CLUSTER_THEME_IDS.indexOf(clusterTheme) + 1) % CLUSTER_THEME_IDS.length]
  setCluster(true)
  setClusterTheme(next)
  return CLUSTER_THEMES[next]
}
