{{/*
Fonctions communes du chart collector.
Les ressources d'un service portent son nom (catalog-service, web...) : une seule release
par namespace.
*/}}

{{/* Libellés de sélection d'un service. Argument : dict "root" $ "name" <service>. */}}
{{- define "collector.selectorLabels" -}}
app.kubernetes.io/name: {{ .name }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
{{- end }}

{{/* Libellés complets d'un service. */}}
{{- define "collector.labels" -}}
{{ include "collector.selectorLabels" . }}
app.kubernetes.io/part-of: collector-shop
app.kubernetes.io/version: {{ include "collector.tag" . | quote }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .root.Chart.Name .root.Chart.Version | replace "+" "_" }}
{{- end }}

{{/* Libellés des ressources communes (Gateway). Argument : $. */}}
{{- define "collector.commonLabels" -}}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: collector-shop
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{- end }}

{{/*
Étiquette de l'image : celle du service, sinon image.tag, sinon appVersion. Avec
image.requireImmutableTag (staging, production), seule une étiquette sha-<SHA court> est acceptée :
une étiquette de branche désigne une image différente d'un jour à l'autre.
*/}}
{{- define "collector.tag" -}}
{{- $tag := dig "image" "tag" "" .svc | default .root.Values.image.tag | default .root.Chart.AppVersion -}}
{{- if and .root.Values.image.requireImmutableTag (not (regexMatch "^sha-[0-9a-f]{7,40}$" $tag)) -}}
{{- fail (printf "image de %s : étiquette sha-<SHA court> attendue, %q reçue (--set image.tag=sha-...)" .name $tag) -}}
{{- end -}}
{{- $tag -}}
{{- end }}

{{/* Référence complète de l'image : <registry>/<service>:<tag>, ou image.repository du service. */}}
{{- define "collector.image" -}}
{{- $repository := dig "image" "repository" "" .svc | default (printf "%s/%s" .root.Values.image.registry .name) -}}
{{- printf "%s:%s" $repository (include "collector.tag" .) -}}
{{- end }}

{{/*
Réglage d'un service : sa propre section si elle existe, sinon celle de defaults. Une section
du service remplace celle de defaults en entier (pas de fusion). Renvoie du YAML.
Argument : dict "root" $ "svc" <service> "key" <nom de la section>.
*/}}
{{- define "collector.setting" -}}
{{- if hasKey .svc .key -}}
{{- toYaml (get .svc .key) -}}
{{- else -}}
{{- toYaml (get .root.Values.defaults .key) -}}
{{- end -}}
{{- end }}

{{/*
Filtre ResponseHeaderModifier commun aux routes : en-têtes de sécurité (gateway.responseHeaders),
HSTS si le listener HTTPS est actif. Argument : le contexte racine.
*/}}
{{- define "collector.responseHeaders" -}}
{{- $headers := .Values.gateway.responseHeaders -}}
- type: ResponseHeaderModifier
  responseHeaderModifier:
    set:
      {{- range $name, $value := $headers.set }}
      - name: {{ $name }}
        value: {{ $value | quote }}
      {{- end }}
      {{- if and .Values.gateway.tls.enabled $headers.hsts }}
      - name: Strict-Transport-Security
        value: {{ $headers.hsts | quote }}
      {{- end }}
    {{- with $headers.remove }}
    remove: {{ toJson . }}
    {{- end }}
{{- end }}
