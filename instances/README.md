# Instance settings

One optional `<instance>.json` file per instance, read by `npm run deploy -- <instance>`.
All settings are optional; see "Instance settings" in the main README.

```json
{
  "region": "ap-southeast-2",
  "domainName": "mysite.mydomain.com",
  "certificateArn": "arn:aws:acm:us-east-1:123456789012:certificate/…",
  "hostedZoneId": "Z0123456789ABC"
}
```
